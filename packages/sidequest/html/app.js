const resourceName = typeof GetParentResourceName === 'function' ? GetParentResourceName() : 'sidequest';
const overlay = document.getElementById('overlay');
const form = document.getElementById('report-form');
const receipt = document.getElementById('receipt-view');
const catSelect = document.getElementById('category');
const descInput = document.getElementById('description');
const charCount = document.getElementById('char-count');
const errorBox = document.getElementById('error-box');
const submitBtn = document.getElementById('submit-btn');
const receiptRef = document.getElementById('receipt-ref');
const receiptUrl = document.getElementById('receipt-url');
let currentTrackingUrl = '';

function postNui(event, data) {
  return fetch('https://' + resourceName + '/' + event, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data || {})
  }).then(function(r) { return r.json(); });
}

function closeModal() {
  overlay.classList.add('hidden');
  postNui('close', {}).catch(function() {});
}

descInput.addEventListener('input', function() {
  charCount.textContent = descInput.value.length + ' / 1500';
});

document.getElementById('close-btn').addEventListener('click', closeModal);
document.getElementById('cancel-btn').addEventListener('click', closeModal);
document.getElementById('done-btn').addEventListener('click', closeModal);

document.getElementById('copy-link-btn').addEventListener('click', function() {
  if (!currentTrackingUrl) return;
  const el = document.createElement('textarea');
  el.value = currentTrackingUrl;
  document.body.appendChild(el);
  el.select();
  document.execCommand('copy');
  document.body.removeChild(el);
  this.textContent = 'Copied!';
});

document.addEventListener('keydown', function(e) {
  if (e.key === 'Escape' && !overlay.classList.contains('hidden')) {
    closeModal();
  }
});

form.addEventListener('submit', function(e) {
  e.preventDefault();
  errorBox.classList.add('hidden');
  const description = descInput.value.trim();
  if (description.length < 10) {
    errorBox.textContent = 'Please enter at least 10 characters.';
    errorBox.classList.remove('hidden');
    return;
  }
  submitBtn.disabled = true;
  submitBtn.textContent = 'Sending...';
  postNui('submitReport', {
    category: catSelect.value,
    resourceName: document.getElementById('resource-name').value.trim(),
    description: description,
    reproductionSteps: document.getElementById('repro-steps').value.trim()
  }).then(function(res) {
    if (res && !res.ok) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Submit Report';
      errorBox.textContent = res.error || 'Validation failed.';
      errorBox.classList.remove('hidden');
    }
  }).catch(function() {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Submit Report';
    errorBox.textContent = 'Failed to reach FiveM client resource.';
    errorBox.classList.remove('hidden');
  });
});

window.addEventListener('message', function(event) {
  const data = event.data || {};
  if (data.action === 'open') {
    const cats = Array.isArray(data.categories) && data.categories.length
      ? data.categories
      : ['Gameplay bugs', 'UI / NUI', 'Crashes', 'Economy / Inventory', 'Vehicle / Map', 'Other issues'];
    catSelect.innerHTML = '';
    cats.forEach(function(c) {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c;
      catSelect.appendChild(opt);
    });
    descInput.value = '';
    document.getElementById('resource-name').value = '';
    document.getElementById('repro-steps').value = '';
    charCount.textContent = '0 / 1500';
    errorBox.classList.add('hidden');
    submitBtn.disabled = false;
    submitBtn.textContent = 'Submit Report';
    form.classList.remove('hidden');
    receipt.classList.add('hidden');
    overlay.classList.remove('hidden');
  } else if (data.action === 'close') {
    overlay.classList.add('hidden');
  } else if (data.action === 'result') {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Submit Report';
    if (data.ok) {
      currentTrackingUrl = data.trackingUrl || '';
      receiptRef.textContent = data.referenceCode || 'SUBMITTED';
      receiptUrl.textContent = currentTrackingUrl || 'Check SIDEQUEST FIXLOOP';
      document.getElementById('copy-link-btn').textContent = 'Copy Tracking Link';
      form.classList.add('hidden');
      receipt.classList.remove('hidden');
    } else {
      errorBox.textContent = data.error || 'Failed to submit report to SIDEQUEST.';
      errorBox.classList.remove('hidden');
    }
  }
});
