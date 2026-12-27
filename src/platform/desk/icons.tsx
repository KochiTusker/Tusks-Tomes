// The menu's pictures, drawn here because the two apps use different versions
// of their icon library.
const PATHS = {
  home: "M3 11 12 4l9 7v9h-6v-6H9v6H3z",
  library: "M5 4h5v16H5zM10 4h4v16h-4zM15 5l4-1 3 15-4 1z",
  folders: "M3 6h7l2 2h9v11H3z",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6",
  help: "M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2M12 18v.1M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20",
  back: "M15 5l-7 7 7 7",
  good: "M5 13l4 4L19 7",
  warn: "M12 4 3 20h18zM12 10v4M12 17v.1",
  off: "M6 12h12",
};
export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="desk-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
