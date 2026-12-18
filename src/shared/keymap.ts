import codes from './keycodes.json';

/** uiohook keycode → okunabilir etiket (örn. 16 → "Q"). Bilinmeyen kod → "K<kod>". */
const CODE_TO_LABEL = new Map<number, string>();
for (const [name, code] of Object.entries(codes as Record<string, number>)) {
  if (!CODE_TO_LABEL.has(code)) CODE_TO_LABEL.set(code, prettify(name));
}

function prettify(name: string): string {
  const map: Record<string, string> = {
    Backquote: '`',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Meta: 'Cmd',
    MetaRight: 'Cmd R',
    CtrlRight: 'Ctrl R',
    AltRight: 'Alt R',
    ShiftRight: 'Shift R'
  };
  if (map[name]) return map[name];
  return name.replace(/^Numpad/, 'Num ');
}

const MODIFIER_LABELS = new Set(['Shift', 'Shift R', 'Ctrl', 'Ctrl R', 'Alt', 'Alt R', 'Cmd', 'Cmd R', 'CapsLock', 'NumLock']);

export function keyLabel(code: number): string {
  return CODE_TO_LABEL.get(code) ?? `K${code}`;
}

export function isModifier(code: number): boolean {
  return MODIFIER_LABELS.has(keyLabel(code));
}

/** uiohook fare düğmesi numarası → etiket */
export function mouseButtonLabel(button: number): keyof import('./types').ClickCounts {
  switch (button) {
    case 1:
      return 'left';
    case 2:
      return 'right';
    case 3:
      return 'middle';
    default:
      return 'other';
  }
}

/** LoL'de anlamlı tuşların sabit sırası (dağılım grafiğinde önce bunlar gösterilir). */
export const LOL_KEY_ORDER = ['Q', 'W', 'E', 'R', 'D', 'F', '1', '2', '3', '4', '5', '6', '7', 'Space', 'Tab', 'A', 'S', 'B', 'P', 'Y', 'G', 'V', 'Z', 'X', 'C', 'Escape'];
