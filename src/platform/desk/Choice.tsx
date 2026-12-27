import { useId } from "react";

interface Props<T extends string> {
  /** What is being chosen, for a screen reader. */
  label: string;
  options: ReadonlyArray<readonly [value: T, text: string]>;
  value: T;
  onChoose: (value: T) => void;
}

/** One of a few, side by side. Real radio buttons, so arrow keys work. */
export function Choice<T extends string>({ label, options, value, onChoose }: Props<T>) {
  const name = useId();
  return (
    <fieldset className="desk-choice">
      <legend className="desk-hidden">{label}</legend>
      {options.map(([v, text]) => (
        <label key={v}>
          <input type="radio" name={name} value={v} checked={value === v} onChange={() => onChoose(v)} />
          {text}
        </label>
      ))}
    </fieldset>
  );
}
