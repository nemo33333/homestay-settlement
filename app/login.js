(async () => {
  'use strict';
  const { t, translateShell } = HomeStayLanguage;
  translateShell();
  const $ = id => document.getElementById(id), panel = document.querySelector('.login-panel');
  let setup = false;
  $('http-note').hidden = location.protocol === 'https:';
  try {
    const response = await fetch('/api/session');
    if (!response.ok) throw new Error(t("Could not connect. Check the Docker container, then reload this page."));
    const session = await response.json();
    if (session.authenticated) { location.replace('/'); return; }
    setup = session.setup;
    $('login-title').textContent = setup ? t("Set up your shared books") : t("Welcome back");
    $('login-description').textContent = setup ? t("Choose one password for the people using HomeStay at home.") : t("Sign in to your household’s bookings, expenses and settlement.");
    $('setup-fields').hidden = !setup; $('setup-key').required = setup;
    $('confirm-field').hidden = !setup; $('confirm-password').required = setup;
    $('password').autocomplete = setup ? 'new-password' : 'current-password';
    $('password-help').textContent = setup ? t("Use 12–128 characters. Choose a different password from your NAS administrator password.") : t("Use the password shared with your household.");
    $('login-button').textContent = setup ? t("Create password & open books") : t("Sign in");
    $('login-form').hidden = false;
    (setup ? $('setup-key') : $('password')).focus();
  } catch (error) { $('login-title').textContent = t("Connection needs attention"); $('login-error').textContent = t(error.message); }
  finally { panel.setAttribute('aria-busy', 'false'); }
  $('login-form').addEventListener('submit', async event => {
    event.preventDefault(); $('login-error').textContent = '';
    if (setup && $('password').value !== $('confirm-password').value) {
      $('login-error').textContent = t("The passwords do not match. Check both fields."); $('confirm-password').focus(); return;
    }
    const button = $('login-button'), label = button.textContent;
    button.disabled = true; button.textContent = t("Opening books…"); panel.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(setup ? '/api/setup' : '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HomeStay-Request': '1' }, body: JSON.stringify({ key: $('setup-key').value.trim(), password: $('password').value }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || t("Could not sign in. Try again."));
      $('password').value = ''; $('confirm-password').value = ''; $('setup-key').value = '';
      location.replace('/');
    } catch (error) { $('login-error').textContent = t(error.message); }
    finally { button.disabled = false; button.textContent = label; panel.setAttribute('aria-busy', 'false'); }
  });
})();
