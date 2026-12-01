import { useState } from 'react';
import { Moon, Sun } from 'lucide-react';

type Theme = 'light' | 'dark';

function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(currentTheme);

  const toggle = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('etomes-theme', next);
    } catch {
      /* storage unavailable: ignore */
    }
    setTheme(next);
  };

  const label = theme === 'dark' ? '切换到浅色主题' : '切换到深色主题';
  return (
    <button type="button" onClick={toggle} aria-label={label} title={label} className="et-icon-btn">
      {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}
