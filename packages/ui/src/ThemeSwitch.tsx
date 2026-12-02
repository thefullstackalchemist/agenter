import { useState } from "react";
import { applyTheme, loadThemePref, type ThemePref } from "./theme";

const OPTIONS: { value: ThemePref; label: string; icon: JSX.Element }[] = [
  {
    value: "system",
    label: "Match OS setting",
    icon: (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <rect x="2.5" y="3.5" width="15" height="10" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M7 17h6M10 13.5V17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    value: "light",
    label: "Light",
    icon: (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M10 1.8v2.2M10 16v2.2M1.8 10h2.2M16 10h2.2M4.2 4.2l1.6 1.6M14.2 14.2l1.6 1.6M4.2 15.8l1.6-1.6M14.2 5.8l1.6-1.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    value: "dark",
    label: "Dark",
    icon: (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M16.5 12.3A7 7 0 0 1 7.7 3.5a7 7 0 1 0 8.8 8.8z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      </svg>
    ),
  },
];

export function ThemeSwitch() {
  const [pref, setPref] = useState<ThemePref>(loadThemePref);
  return (
    <div className="theme-switch" role="group" aria-label="Color theme">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.label}
          aria-label={o.label}
          aria-pressed={pref === o.value}
          onClick={() => {
            setPref(o.value);
            applyTheme(o.value);
          }}
        >
          {o.icon}
        </button>
      ))}
    </div>
  );
}
