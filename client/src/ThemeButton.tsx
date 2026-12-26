import { Icon } from './icons';
import { setThemeChoice, useTheme } from './theme';

/** Switches between light and dark. "Same as device" is on the account page. */
export function ThemeButton() {
  const { theme } = useTheme();
  const next = theme === 'dark' ? 'light' : 'dark';
  const label = `Switch to the ${next} theme`;
  return (
    <button
      type="button"
      className="icon-button theme-button"
      aria-label={label}
      title={label}
      onClick={() => setThemeChoice(next)}
    >
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={21} />
    </button>
  );
}
