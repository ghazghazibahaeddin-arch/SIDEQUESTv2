import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./helpers/next-test-loader.mjs', import.meta.url);

const { validateFivemResourceZip, AssetValidationError } = await import('../src/lib/asset-storage.ts');

// Pure JS CRC-32 table so tests run across any Node.js runtime without zlib.crc32 dependency
const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoredZip(entries) {
  const localChunks = [];
  const cdChunks = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || '', 'utf8');
    const c = crc32(dataBuf);

    const localHdr = Buffer.alloc(30 + nameBuf.length);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0, 6);
    localHdr.writeUInt16LE(0, 8); // store
    localHdr.writeUInt16LE(0, 10);
    localHdr.writeUInt16LE(0, 12);
    localHdr.writeUInt32LE(c, 14);
    localHdr.writeUInt32LE(dataBuf.length, 18);
    localHdr.writeUInt32LE(dataBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);
    nameBuf.copy(localHdr, 30);

    localChunks.push(localHdr, dataBuf);

    const cdHdr = Buffer.alloc(46 + nameBuf.length);
    cdHdr.writeUInt32LE(0x02014b50, 0);
    cdHdr.writeUInt16LE(20, 4);
    cdHdr.writeUInt16LE(20, 6);
    cdHdr.writeUInt16LE(0, 8);
    cdHdr.writeUInt16LE(0, 10);
    cdHdr.writeUInt16LE(0, 12);
    cdHdr.writeUInt16LE(0, 14);
    cdHdr.writeUInt32LE(c, 16);
    cdHdr.writeUInt32LE(dataBuf.length, 20);
    cdHdr.writeUInt32LE(dataBuf.length, 24);
    cdHdr.writeUInt16LE(nameBuf.length, 28);
    cdHdr.writeUInt16LE(0, 30);
    cdHdr.writeUInt16LE(0, 32);
    cdHdr.writeUInt16LE(0, 34);
    cdHdr.writeUInt16LE(0, 36);
    cdHdr.writeUInt32LE(0, 38);
    cdHdr.writeUInt32LE(offset, 42);
    nameBuf.copy(cdHdr, 46);
    cdChunks.push(cdHdr);

    offset += localHdr.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

test('validateFivemResourceZip accepts valid fxmanifest.lua root archive and computes SHA-256', () => {
  const zip = buildStoredZip([
    { name: 'fxmanifest.lua', data: "fx_version 'cerulean'\ngame 'gta5'\n" },
    { name: 'server/main.lua', data: 'print("ok")\n' },
    { name: 'Sidequest.Server.net.dll', data: Buffer.from([0x00, 0x01]) },
  ]);
  const res = validateFivemResourceZip({ fileName: 'sq-garage-1.0.0.zip', buffer: zip });
  assert.equal(res.manifestPath, 'fxmanifest.lua');
  assert.equal(res.entryCount, 3);
  assert.match(res.sha256, /^[a-f0-9]{64}$/);
});

test('validateFivemResourceZip accepts single top-level resource folder with __resource.lua', () => {
  const zip = buildStoredZip([
    { name: 'sq-hud/__resource.lua', data: "resource_manifest_version '44febabe-d386-4d18-afbe-5e627f4af937'\n" },
    { name: 'sq-hud/client.lua', data: 'Citizen.CreateThread(function() end)\n' },
  ]);
  const res = validateFivemResourceZip({ fileName: 'sq-hud.zip', buffer: zip });
  assert.equal(res.manifestPath, 'sq-hud/__resource.lua');
});

test('validateFivemResourceZip rejects archive missing fxmanifest.lua or __resource.lua', () => {
  const zip = buildStoredZip([
    { name: 'README.md', data: '# Hello' },
    { name: 'a/b/fxmanifest.lua', data: 'too deep' },
  ]);
  assert.throws(
    () => validateFivemResourceZip({ fileName: 'missing-manifest.zip', buffer: zip }),
    AssetValidationError
  );
});

test('validateFivemResourceZip blocks zip-slip path traversal and absolute paths', () => {
  const traversal = buildStoredZip([
    { name: 'fxmanifest.lua', data: 'ok' },
    { name: '../escaped.lua', data: 'bad' },
  ]);
  assert.throws(
    () => validateFivemResourceZip({ fileName: 'traversal.zip', buffer: traversal }),
    /unsafe path traversal/i
  );

  const absZip = buildStoredZip([
    { name: 'fxmanifest.lua', data: 'ok' },
    { name: '/etc/passwd', data: 'bad' },
  ]);
  assert.throws(
    () => validateFivemResourceZip({ fileName: 'abs.zip', buffer: absZip }),
    /unsafe path traversal/i
  );
});

test('validateFivemResourceZip blocks native executables, shell scripts, and non-.net.dll libraries', () => {
  for (const badFile of ['payload.exe', 'install.sh', 'native.dll']) {
    const zip = buildStoredZip([
      { name: 'fxmanifest.lua', data: 'ok' },
      { name: badFile, data: 'binary' },
    ]);
    assert.throws(
      () => validateFivemResourceZip({ fileName: 'unsafe.zip', buffer: zip }),
      AssetValidationError
    );
  }
});

test('validateFivemResourceZip rejects non-zip extensions and invalid headers', () => {
  assert.throws(
    () => validateFivemResourceZip({ fileName: 'script.rar', buffer: Buffer.alloc(64) }),
    AssetValidationError
  );
  assert.throws(
    () => validateFivemResourceZip({ fileName: 'fake.zip', buffer: Buffer.from('not-a-zip-archive-at-all-12345') }),
    AssetValidationError
  );
});
