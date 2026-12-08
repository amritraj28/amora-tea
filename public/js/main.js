// main.js — shared across all public pages

function highlightNav() {
  var here = location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('nav.main-nav a').forEach(function (a) {
    var target = a.getAttribute('href');
    if (target === here) a.classList.add('active');
  });
}

function bindForm(formId, type, extraTransform) {
  var form = document.getElementById(formId);
  if (!form) return;
  var msg = form.querySelector('.form-msg');

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var data = {};
    new FormData(form).forEach(function (v, k) { data[k] = v; });
    if (extraTransform) data = extraTransform(data);

    var btn = form.querySelector('button[type="submit"]');
    var original = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Sending...';

    fetch('/api/' + type, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    })
      .then(function (r) { return r.json().then(function (b) { return { status: r.status, body: b }; }); })
      .then(function (res) {
        btn.disabled = false;
        btn.textContent = original;
        if (res.body.ok) {
          msg.textContent = 'Thank you — we\u2019ve received your submission and will be in touch soon.';
          msg.className = 'form-msg ok';
          form.reset();
        } else {
          msg.textContent = res.body.error || 'Something went wrong. Please try again.';
          msg.className = 'form-msg err';
        }
      })
      .catch(function () {
        btn.disabled = false;
        btn.textContent = original;
        msg.textContent = 'Network error — please check your connection and try again.';
        msg.className = 'form-msg err';
      });
  });
}

document.addEventListener('DOMContentLoaded', highlightNav);
