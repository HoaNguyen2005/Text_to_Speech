document.addEventListener('DOMContentLoaded', () => {
  const button = document.getElementById('tts-resend');
  if (!button || !Number(button.dataset.wait)) return;
  const end = Date.now() + Number(button.dataset.wait) * 1000;
  const timer = button.querySelector('span');
  function tick() {
    const seconds = Math.ceil((end - Date.now()) / 1000);
    button.disabled = seconds > 0;
    timer.textContent = seconds > 0 ? ' (' + seconds + 's)' : '';
    if (seconds > 0) setTimeout(tick, 1000);
  }
  tick();
});
