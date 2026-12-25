import assert from 'node:assert/strict';
import test from 'node:test';
import {
  WORKSPACE_BY_ID,
  WORKSPACE_REGISTRY,
  getVisibleWorkspacesForRoles,
  getWorkspaceDef,
  getWorkspaceDisplayName,
} from '../src/lib/workspaces.ts';

test('WORKSPACE_REGISTRY defines separate workspaces for every user category including regular Player', () => {
  const ids = WORKSPACE_REGISTRY.map((w) => w.id);
  assert.deepEqual(ids, [
    'player',
    'server_os',
    'creator_hub',
    'developer_workbench',
    'community_os',
    'asset_studio',
    'managed_ops',
    'admin',
  ]);

  const player = getWorkspaceDef('player');
  assert.equal(player.billingScope, 'personal');
  assert.equal(player.primaryPlanId, 'player_plus');
  assert.deepEqual(player.integrationKeys, ['discord_oauth']);

  // Verify every non-admin workspace maps cleanly to a role group and plan
  for (const ws of WORKSPACE_REGISTRY) {
    assert.ok(ws.labelEn.length > 0);
    assert.ok(ws.labelAr.length > 0);
    assert.ok(ws.userTypesEn.length > 0);
    assert.ok(ws.integrationKeys.length > 0);
    assert.ok(ws.primaryNav.length > 0);
  }
});

test('FiveM Server OS and YouTube Creator Hub remain completely isolated workspaces', () => {
  const serverOs = WORKSPACE_BY_ID.server_os;
  const creatorHub = WORKSPACE_BY_ID.creator_hub;

  assert.notEqual(serverOs.id, creatorHub.id);
  assert.notEqual(serverOs.billingScope, creatorHub.billingScope);
  assert.equal(serverOs.primaryPlanId, 'server');
  assert.equal(creatorHub.primaryPlanId, 'creator');

  // Server OS has FiveM & Discord, NOT YouTube/Twitch/OBS
  assert.ok(serverOs.integrationKeys.includes('fivem_resource'));
  assert.ok(!serverOs.integrationKeys.includes('youtube_oauth'));
  assert.ok(!serverOs.integrationKeys.includes('twitch_oauth'));
  assert.ok(!serverOs.integrationKeys.includes('obs_bridge'));

  // Creator Hub has YouTube, Twitch & OBS, NOT FiveM
  assert.ok(creatorHub.integrationKeys.includes('youtube_oauth'));
  assert.ok(creatorHub.integrationKeys.includes('twitch_oauth'));
  assert.ok(creatorHub.integrationKeys.includes('obs_bridge'));
  assert.ok(!creatorHub.integrationKeys.includes('fivem_resource'));
});

test('getVisibleWorkspacesForRoles hides admin workspace from regular users and shows it to staff', () => {
  const regular = getVisibleWorkspacesForRoles(['Player', 'Server Owner', 'Creator']);
  assert.equal(regular.some((w) => w.id === 'admin'), false);
  assert.equal(regular.some((w) => w.id === 'player'), true);
  assert.equal(regular.some((w) => w.id === 'server_os'), true);
  assert.equal(regular.some((w) => w.id === 'creator_hub'), true);

  const mod = getVisibleWorkspacesForRoles(['SIDEQUEST Moderator']);
  assert.equal(mod.some((w) => w.id === 'admin'), true);

  const admin = getVisibleWorkspacesForRoles(['SIDEQUEST Administrator']);
  assert.equal(admin.some((w) => w.id === 'admin'), true);
});

test('getWorkspaceDef falls back to player and getWorkspaceDisplayName respects locale', () => {
  assert.equal(getWorkspaceDef('unknown_workspace').id, 'player');
  assert.equal(getWorkspaceDef(null).id, 'player');
  assert.equal(getWorkspaceDisplayName('creator_hub', 'en'), 'Creator Hub');
  assert.equal(getWorkspaceDisplayName('creator_hub', 'ar'), 'مركز صنّاع المحتوى');
});
