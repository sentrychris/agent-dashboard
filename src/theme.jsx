import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Palette } from 'lucide-react';

const storageKey = 'agent-dashboard.theme';
const themes = {
  ember: { name: 'Ember', description: 'Graphite operations console' },
  tide: { name: 'Tide', description: 'Deep-water glass' },
  orchid: { name: 'Orchid', description: 'Paper and plum · Light' },
  aurora: { name: 'Aurora', description: 'An illuminated night sky' },
};

function savedTheme() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (Object.hasOwn(themes, saved)) return saved;
  } catch {
    // The picker also works when browser storage is unavailable.
  }
  return 'ember';
}

export function ThemePicker() {
  const [theme, setTheme] = useState(savedTheme);
  const [expanded, setExpanded] = useState(false);
  const menuId = useId();
  const picker = useRef(null);
  const toggle = useRef(null);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const sync = (event) => {
      if (event.key === storageKey || event.key === null) setTheme(savedTheme());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const dismiss = (event) => {
      if (!picker.current?.contains(event.target)) setExpanded(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [expanded]);

  function choose(next) {
    setTheme(next);
    setExpanded(false);
    toggle.current?.focus();
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // The current tab can keep the selected theme without storing it.
    }
  }

  return <div className="theme-picker" ref={picker}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false); }}
    onKeyDown={(event) => {
      if (event.key !== 'Escape' || !expanded) return;
      event.stopPropagation();
      setExpanded(false);
      toggle.current?.focus();
    }}>
    <button className="theme-toggle" type="button" ref={toggle} aria-label={`Color theme: ${themes[theme].name}`}
      aria-expanded={expanded} aria-controls={menuId} onClick={() => setExpanded(!expanded)}>
      <Palette size={15} aria-hidden="true" /> {themes[theme].name} <ChevronDown size={12} aria-hidden="true" />
    </button>
    <div id={menuId} className="theme-menu" hidden={!expanded}>
      <span className="theme-menu-title">Appearance</span>
      <div className="theme-choices" role="group" aria-label="Choose a workspace theme">
        {Object.entries(themes).map(([id, { name, description }]) => <button className="theme-option" type="button"
          key={id} aria-pressed={id === theme} onClick={() => choose(id)}>
          <span className="theme-preview" data-theme={id} aria-hidden="true"><i /><i /><i /></span>
          <span className="theme-option-name">{name}{id === theme && <Check size={13} aria-hidden="true" />}</span>
          <span className="theme-option-description">{description}</span>
        </button>)}
      </div>
    </div>
  </div>;
}
