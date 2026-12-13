// The opaque inks in FrogSketch's Professional stroke palette.
const families = [
  ['Neutrals', '#222624 #fafaf7'],
  ['Gray', '#f0f1f0 #d6d9d7 #b6bcb9 #8b9490 #414a47'],
  ['Brown', '#f2eae5 #decac0 #c6aa9c #a68776 #6f5747'],
  ['Cyan', '#e3eff2 #c2dce1 #94bcc5 #62969f #397582'],
  ['Blue', '#e4edf1 #c8dce5 #9fbecd #6d97ac #356078'],
  ['Violet', '#ece7f0 #d8cbe0 #bca9c8 #9179a3 #66507a'],
  ['Grape', '#f1e7ee #e2ccdd #c5a0bd #9d7695 #784f70'],
  ['Pink', '#f4e7ee #e9cee0 #d5a5c0 #bf789e #a3557c'],
  ['Green', '#e6f0ec #cce0d7 #a5c9b8 #77a28b #2f6b57'],
  ['Teal', '#e1f0ed #c3ddd7 #98c0b6 #68978c #386e68'],
  ['Yellow', '#faf2dc #f2dfad #e6c97a #d0a84f #b38b30'],
  ['Orange', '#f8ebe2 #f0d3bf #e4ac88 #c97f52 #a95f2b'],
  ['Red', '#f7e9eb #edcfd3 #deadb4 #be7984 #994a55'],
];

export const professionalPalette = families.map(([name, values]) => ({name, colors: values.split(' ')}));
const familiesByName = new Map(professionalPalette.map(({name, colors}) => [name, colors]));
export const quickColors = [
  ['Graphite', familiesByName.get('Neutrals')[0]],
  ...['Red', 'Green', 'Blue', 'Yellow'].map(name => [name, familiesByName.get(name).at(-1)]),
];

const shadeNames = ['Very light', 'Light', 'Medium', 'Deep', 'Dark'];
const neutralNames = ['Graphite', 'Warm white'];

function normalizeHex(input) {
  const value = input.trim().replace(/^#/, '').toLowerCase();
  if (/^[a-f0-9]{3}$/.test(value)) return '#' + [...value].map(digit => digit.repeat(2)).join('');
  return /^[a-f0-9]{6}$/.test(value) ? '#' + value : null;
}

function makeSwatch(color, name, className) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.title = `${name} (${color})`;
  button.setAttribute('aria-label', name);
  button.style.setProperty('--swatch', color);
  return button;
}

function addShades(container) {
  const buttons = [];
  for (const {name, colors} of professionalPalette) {
    const group = document.createElement('div');
    group.className = 'ink-family';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', name);
    const label = document.createElement('span');
    label.textContent = name;
    label.setAttribute('aria-hidden', 'true');
    const swatches = document.createElement('div');
    swatches.className = 'family-swatches';
    colors.forEach((color, index) => {
      const title = name === 'Neutrals' ? neutralNames[index] : `${shadeNames[index]} ${name.toLowerCase()}`;
      const button = makeSwatch(color, title, 'ink-shade');
      button.dataset.shade = color;
      buttons.push(button);
      swatches.append(button);
    });
    group.append(label, swatches);
    container.append(group);
  }
  return buttons;
}

export function createPalette({onSelect}) {
  const dialog = document.getElementById('palette-dialog');
  const trigger = document.getElementById('color-picker');
  const hex = document.getElementById('palette-hex');
  const preview = document.getElementById('palette-preview');
  const error = document.getElementById('palette-error');
  const apply = document.getElementById('palette-apply');
  const range = ['red', 'green', 'blue'].map(name => document.getElementById(`palette-${name}`));
  const outputs = range.map(input => document.getElementById(`${input.id}-value`));
  const quick = quickColors.map(([name, color]) => {
    const button = makeSwatch(color, name, 'swatch');
    button.dataset.color = color;
    trigger.before(button);
    return button;
  });
  const shades = addShades(document.getElementById('palette-families'));
  let active = quickColors[0][1];
  let draft = active;

  function update(color) {
    active = color;
    let hasQuickColor = false;
    for (const button of quick) {
      const selected = color === button.dataset.color;
      button.setAttribute('aria-pressed', String(selected));
      hasQuickColor ||= selected;
    }
    trigger.setAttribute('aria-pressed', String(!hasQuickColor));
    trigger.style.setProperty('--swatch', color);
  }

  function showDraft(color, preserveHexText = false) {
    draft = color;
    hex.setAttribute('aria-invalid', String(!color));
    error.hidden = !!color;
    apply.disabled = !color;
    for (const swatch of shades) swatch.setAttribute('aria-pressed', String(swatch.dataset.shade === color));
    if (!color) return;
    if (!preserveHexText) hex.value = color;
    preview.style.setProperty('--swatch', color);
    range.forEach((input, index) => {
      const offset = index * 2 + 1;
      const value = Number.parseInt(color.slice(offset, offset + 2), 16);
      input.value = value;
      outputs[index].value = value;
    });
  }

  function open() {
    if (dialog.open) return;
    showDraft(active);
    dialog.showModal();
    trigger.setAttribute('aria-expanded', 'true');
  }

  function confirm() {
    if (!draft) return;
    dialog.close();
    onSelect(draft);
  }

  for (const button of quick) button.addEventListener('click', () => onSelect(button.dataset.color));
  for (const swatch of shades) swatch.addEventListener('click', () => showDraft(swatch.dataset.shade));
  for (const input of range) input.addEventListener('input', () => {
    const rgb = range.map(channel => Number(channel.value).toString(16).padStart(2, '0'));
    showDraft('#' + rgb.join(''));
  });
  hex.addEventListener('input', () => showDraft(normalizeHex(hex.value), true));
  hex.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    confirm();
  });
  trigger.addEventListener('click', open);
  apply.addEventListener('click', confirm);
  document.getElementById('palette-cancel').addEventListener('click', () => dialog.close());
  document.getElementById('palette-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => trigger.setAttribute('aria-expanded', 'false'));
  return {open, update, dialog};
}
