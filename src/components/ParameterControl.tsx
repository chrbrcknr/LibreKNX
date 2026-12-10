import React from 'react';
import { DeviceParameter } from '../types/knx';

interface ParameterControlProps {
  param: DeviceParameter;
  inputId: string;
  compact?: boolean;
  onChange: (nextVal: string | number | boolean) => void;
}

export const ParameterControl: React.FC<ParameterControlProps> = ({
  param,
  inputId,
  compact = false,
  onChange,
}) => {
  const isReadOnly = Boolean(param.readOnly);

  const showSlider =
    !isReadOnly &&
    param.type === 'number' &&
    param.min !== undefined &&
    param.max !== undefined &&
    param.max - param.min > 1 &&
    (param.uiHint === 'slider' ||
      (param.min === 0 && param.max === 100 && param.unit === '%'));

  const useRadioWidget =
    param.type === 'select' &&
    param.options &&
    param.uiHint === 'radio' &&
    param.options.length > 0 &&
    param.options.length <= 4;

  const useSelectCheckbox =
    param.type === 'select' &&
    param.options &&
    param.uiHint === 'checkbox' &&
    param.options.length === 2;

  if (useRadioWidget && param.options) {
    const useSegmented =
      !compact &&
      param.options.length <= 3 &&
      param.options.every((o) => o.label.length <= 18);

    if (useSegmented) {
      return (
        <div
          id={inputId}
          role="radiogroup"
          aria-label={param.label}
          className="inline-flex w-full p-0.5 rounded-md bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700"
        >
          {param.options.map((opt) => {
            const selected = String(param.value) === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                disabled={isReadOnly}
                aria-checked={selected}
                onClick={() => onChange(opt.value)}
                className={`flex-1 px-2.5 py-1 text-xs rounded transition-colors truncate disabled:opacity-60 disabled:cursor-not-allowed ${
                  selected
                    ? 'bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-medium'
                }`}
                title={opt.label}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      );
    }

    return (
      <div
        role="radiogroup"
        aria-label={param.label}
        className="space-y-1 py-0.5"
      >
        {param.options.map((opt, optIdx) => {
          const selected = String(param.value) === opt.value;
          return (
            <label
              key={opt.value}
              className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md border text-xs transition-colors ${
                isReadOnly ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'
              } ${
                selected
                  ? 'border-sky-300 dark:border-sky-700 bg-sky-50/70 dark:bg-sky-950/40 text-sky-950 dark:text-sky-100 font-medium'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <input
                id={optIdx === 0 ? `${inputId}-0` : undefined}
                type="radio"
                disabled={isReadOnly}
                name={`radio-${inputId}-${param.id}`}
                value={opt.value}
                checked={selected}
                onChange={() => onChange(opt.value)}
                className="w-3.5 h-3.5 text-sky-700 border-slate-300 focus:ring-sky-600 accent-sky-700 shrink-0"
              />
              <span className="leading-snug">{opt.label}</span>
            </label>
          );
        })}
      </div>
    );
  }

  if (useSelectCheckbox && param.options) {
    const isChecked = String(param.value) === param.options[1].value;
    const currentLabel =
      param.options.find((o) => o.value === String(param.value))?.label ??
      String(param.value);

    return (
      <div className="flex items-center gap-2.5 py-0.5">
        <button
          id={inputId}
          type="button"
          role="switch"
          disabled={isReadOnly}
          aria-checked={isChecked}
          aria-label={param.label}
          onClick={() =>
            onChange(isChecked ? param.options![0].value : param.options![1].value)
          }
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 disabled:opacity-60 disabled:cursor-not-allowed ${
            isReadOnly ? 'cursor-not-allowed' : 'cursor-pointer'
          } ${
            isChecked
              ? 'bg-sky-600 dark:bg-sky-500'
              : 'bg-slate-300 dark:bg-slate-700'
          }`}
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
              isChecked ? 'translate-x-4' : 'translate-x-0.5'
            }`}
          />
        </button>
        <span className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate">
          {currentLabel}
        </span>
      </div>
    );
  }

  if (param.type === 'select' && param.options) {
    return (
      <select
        id={inputId}
        disabled={isReadOnly}
        value={String(param.value)}
        onChange={(e) => onChange(e.target.value)}
        className="w-full min-w-0 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 outline-none transition-colors disabled:opacity-65 disabled:cursor-not-allowed"
      >
        {param.options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    );
  }

  if (param.type === 'boolean') {
    const isChecked = Boolean(param.value);
    return (
      <div className="flex items-center gap-2.5 py-0.5">
        <button
          id={inputId}
          type="button"
          role="switch"
          disabled={isReadOnly}
          aria-checked={isChecked}
          aria-label={param.label}
          onClick={() => onChange(!isChecked)}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 disabled:opacity-60 disabled:cursor-not-allowed ${
            isReadOnly ? 'cursor-not-allowed' : 'cursor-pointer'
          } ${
            isChecked
              ? 'bg-sky-600 dark:bg-sky-500'
              : 'bg-slate-300 dark:bg-slate-700'
          }`}
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
              isChecked ? 'translate-x-4' : 'translate-x-0.5'
            }`}
          />
        </button>
        <span
          className={`text-xs font-medium whitespace-nowrap ${
            isChecked
              ? 'text-sky-800 dark:text-sky-300'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {isChecked ? 'Aktiviert' : 'Deaktiviert'}
        </span>
      </div>
    );
  }

  if (param.type === 'number') {
    const numVal =
      param.value !== '' && Number.isFinite(Number(param.value))
        ? Number(param.value)
        : param.min ?? 0;

    return (
      <div className={showSlider ? 'space-y-1.5' : ''}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-stretch rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus-within:border-sky-500 focus-within:ring-2 focus-within:ring-sky-500/20 overflow-hidden transition-colors">
            <input
              id={inputId}
              type="number"
              disabled={isReadOnly}
              min={param.min}
              max={param.max}
              value={String(param.value)}
              onChange={(e) =>
                onChange(e.target.value === '' ? '' : Number(e.target.value))
              }
              className={`${
                compact ? 'w-20' : 'w-24'
              } px-2.5 py-1.5 text-xs font-mono tabular-nums bg-transparent text-slate-900 dark:text-slate-100 outline-none disabled:opacity-65 disabled:cursor-not-allowed`}
            />
            {param.unit && (
              <span className="px-2 flex items-center text-[11px] font-mono text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900 border-l border-slate-200 dark:border-slate-700 select-none">
                {param.unit}
              </span>
            )}
          </div>
          {param.min !== undefined && param.max !== undefined && (
            <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums whitespace-nowrap">
              {param.min}–{param.max}
            </span>
          )}
        </div>
        {showSlider && (
          <input
            type="range"
            aria-label={`${param.label} Schieberegler`}
            min={param.min}
            max={param.max}
            value={Math.min(param.max!, Math.max(param.min!, numVal))}
            onChange={(e) => onChange(Number(e.target.value))}
            className="w-full h-1.5 accent-sky-600 cursor-pointer block"
          />
        )}
      </div>
    );
  }

  if (
    param.unit?.toUpperCase().includes('RGB') ||
    /^#[0-9A-Fa-f]{6}$/.test(String(param.value))
  ) {
    const hexColor = /^#[0-9A-Fa-f]{6}$/.test(String(param.value))
      ? String(param.value)
      : '#FFFFFF';
    return (
      <div className="flex items-center gap-2">
        <input
          type="color"
          disabled={isReadOnly}
          aria-label={`${param.label} Farbauswahl`}
          value={hexColor}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="w-7 h-7 p-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 cursor-pointer shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
        />
        <input
          id={inputId}
          type="text"
          disabled={isReadOnly}
          value={String(param.value)}
          onChange={(e) => onChange(e.target.value)}
          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 outline-none disabled:opacity-65 disabled:cursor-not-allowed"
        />
      </div>
    );
  }

  return (
    <input
      id={inputId}
      type="text"
      disabled={isReadOnly}
      value={String(param.value)}
      onChange={(e) => onChange(e.target.value)}
      className="w-full min-w-0 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 outline-none disabled:opacity-65 disabled:cursor-not-allowed"
    />
  );
};
