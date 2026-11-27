import { editor } from "../editor/Editor";
import { settings, update, type KeypadLayout } from "../state/settings";

// The keypad types into the current line, so the sheet itself is the history tape.

interface Key {
  /** What the key shows. */
  label: string;
  /** What it types. Defaults to the label. */
  text?: string;
  /** Move the cursor back this many characters afterwards (inside a pair of brackets). */
  back?: number;
  kind?: "op" | "fn";
  act?: "backspace" | "clear" | "enter";
  /** Accessible name when the label is a symbol. */
  name?: string;
}

const k = (label: string, extra: Partial<Key> = {}): Key => ({ label, ...extra });
const fn = (name: string): Key => ({
  label: name,
  text: `${name}()`,
  back: 1,
  kind: "fn",
  name: `${name} function`,
});
const word = (label: string, name?: string): Key => ({
  label,
  text: ` ${label} `,
  kind: "fn",
  name,
});

const AC = k("AC", { act: "clear", kind: "fn", name: "Clear line" });
const DEL = k("⌫", { act: "backspace", kind: "fn", name: "Delete" });
const ENTER = k("↵", { act: "enter", kind: "op", name: "New line" });
const DIV = k("÷", { text: " / ", kind: "op", name: "Divide" });
const MUL = k("×", { text: " * ", kind: "op", name: "Multiply" });
const SUB = k("−", { text: " - ", kind: "op", name: "Minus" });
const ADD = k("+", { text: " + ", kind: "op", name: "Plus" });
const OPEN = k("(", { kind: "fn", name: "Open bracket" });
const CLOSE = k(")", { kind: "fn", name: "Close bracket" });
const PCT = k("%", { kind: "fn", name: "Percent" });
const POW = k("xʸ", { text: "^", kind: "fn", name: "Power" });
const SQRT = k("√", { text: "sqrt()", back: 1, kind: "fn", name: "Square root" });
const PI = k("π", { text: "pi", kind: "fn", name: "Pi" });
const DOT = k(".", { name: "Decimal point" });
const COMMA = k(",", { text: ", ", kind: "fn", name: "Comma" });
const digit = (n: number | string) => k(String(n));

const LAYOUTS: Record<KeypadLayout, { columns: number; keys: Key[] }> = {
  basic: {
    columns: 5,
    keys: [
      AC,
      OPEN,
      CLOSE,
      PCT,
      DEL,
      digit(7),
      digit(8),
      digit(9),
      DIV,
      POW,
      digit(4),
      digit(5),
      digit(6),
      MUL,
      SQRT,
      digit(1),
      digit(2),
      digit(3),
      SUB,
      PI,
      digit(0),
      DOT,
      COMMA,
      ADD,
      ENTER,
    ],
  },
  scientific: {
    columns: 8,
    keys: [
      fn("sin"),
      fn("cos"),
      fn("tan"),
      AC,
      OPEN,
      CLOSE,
      PCT,
      DEL,
      fn("asin"),
      fn("acos"),
      fn("atan"),
      digit(7),
      digit(8),
      digit(9),
      DIV,
      POW,
      fn("ln"),
      fn("log"),
      fn("exp"),
      digit(4),
      digit(5),
      digit(6),
      MUL,
      SQRT,
      k("x²", { text: "^2", kind: "fn", name: "Squared" }),
      k("x!", { text: "!", kind: "fn", name: "Factorial" }),
      k("°", { kind: "fn", name: "Degrees" }),
      digit(1),
      digit(2),
      digit(3),
      SUB,
      PI,
      fn("abs"),
      word("mod", "Modulo"),
      k("e", { kind: "fn", name: "Euler's number" }),
      digit(0),
      DOT,
      COMMA,
      ADD,
      ENTER,
    ],
  },
  programmer: {
    columns: 8,
    keys: [
      k("0x", { kind: "fn", name: "Hexadecimal prefix" }),
      k("0b", { kind: "fn", name: "Binary prefix" }),
      word("AND"),
      word("OR"),
      word("XOR"),
      k("NOT", { text: "NOT ", kind: "fn" }),
      k("<<", { text: " << ", kind: "fn", name: "Shift left" }),
      k(">>", { text: " >> ", kind: "fn", name: "Shift right" }),
      digit("A"),
      digit("B"),
      digit("C"),
      digit(7),
      digit(8),
      digit(9),
      DIV,
      DEL,
      digit("D"),
      digit("E"),
      digit("F"),
      digit(4),
      digit(5),
      digit(6),
      MUL,
      OPEN,
      k("hex", { text: " in hex", kind: "fn", name: "Show in hexadecimal" }),
      k("bin", { text: " in bin", kind: "fn", name: "Show in binary" }),
      k("oct", { text: " in oct", kind: "fn", name: "Show in octal" }),
      digit(1),
      digit(2),
      digit(3),
      SUB,
      CLOSE,
      k("dec", { text: " in dec", kind: "fn", name: "Show in decimal" }),
      word("mod", "Modulo"),
      AC,
      digit(0),
      DOT,
      COMMA,
      ADD,
      ENTER,
    ],
  },
};

const NAMES: { id: KeypadLayout; label: string }[] = [
  { id: "basic", label: "Basic" },
  { id: "scientific", label: "Scientific" },
  { id: "programmer", label: "Programmer" },
];

function press(key: Key) {
  if (key.act === "backspace") editor.backspace();
  else if (key.act === "clear") editor.clearLine();
  else if (key.act === "enter") editor.newLine();
  else if (key === CLOSE && editor.typeOver(")")) return;
  else editor.insert(key.text ?? key.label, key.back ?? 0);
}

export function Keypad() {
  const layout = settings.value.keypadLayout;
  const { columns, keys } = LAYOUTS[layout];
  return (
    <section class="keypad" aria-label="Keypad">
      <div class="keypad-inner" style={{ maxWidth: `${columns * 76}px` }}>
        <div class="keypad-head">
          <div class="segmented" role="tablist" aria-label="Keypad layout">
            {NAMES.map((n) => (
              <button
                type="button"
                role="tab"
                aria-selected={n.id === layout}
                key={n.id}
                onClick={() => update({ keypadLayout: n.id })}
              >
                {n.label}
              </button>
            ))}
          </div>
        </div>
        <div class="keys" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {keys.map((key, i) => (
            <button
              type="button"
              class={`key${key.kind ? ` key-${key.kind}` : ""}`}
              aria-label={key.name}
              key={`${layout}-${i}`}
              // Keep the caret in the sheet: the keypad must not take focus on click.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => press(key)}
            >
              {key.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
