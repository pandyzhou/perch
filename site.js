'use strict';

// Plain links still open each screenshot when JavaScript is unavailable.
const gallery = document.querySelector('.gallery');
const choices = [...gallery.querySelectorAll('.choice')];
const shot = document.querySelector('#shot');
const caption = document.querySelector('#caption');
const expand = document.querySelector('#expand');
const shotLink = document.querySelector('#shot-link');

function showChoice(selected) {
  for (const item of choices) {
    const active = selected === item;
    item.classList.toggle('active', active);
    item.querySelector('.pick').setAttribute('aria-expanded', String(active));
    item.querySelector('.explain').hidden = !active;
  }
  const pick = selected.querySelector('.pick');
  const label = pick.textContent.trim();
  caption.textContent = `Perch / ${label}`;
  shot.alt = `Perch 面板中的${label}`;
  shot.src = pick.href;
  expand.href = pick.href;
  shotLink.href = pick.href;
}

choices.forEach((item, index) => {
  const pick = item.querySelector('.pick');
  const detail = item.querySelector('.explain');
  detail.id = `feature-${index}`;
  pick.setAttribute('role', 'button');
  pick.setAttribute('aria-controls', `${detail.id} shot`);
  pick.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    showChoice(item);
  });
  pick.addEventListener('keydown', (event) => {
    if (event.key === ' ') {
      event.preventDefault();
      showChoice(item);
    }
  });
});
showChoice(choices[0]);
gallery.classList.add('enhanced');

const copy = document.querySelector('#copy-command');
const feedback = copy.querySelector('span');
const command = document.querySelector('#command');
let reset;
copy.hidden = false;
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(command.textContent);
    feedback.textContent = '已复制';
  } catch {
    const range = document.createRange();
    range.selectNodeContents(command);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    feedback.textContent = '请手动复制';
  }
  clearTimeout(reset);
  reset = setTimeout(() => { feedback.textContent = '复制命令'; }, 2500);
});
