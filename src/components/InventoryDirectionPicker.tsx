import { useId } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Check } from 'lucide-react';

export function InventoryDirectionPicker({ label, value, onChange, disabled = false }: {
  label: string; value: '' | 'E' | 'S'; onChange: (value: 'E' | 'S') => void; disabled?: boolean;
}) {
  const name = useId();
  return <fieldset disabled={disabled}>
    <legend className="mb-2 text-sm font-semibold">{label}</legend>
    <div className="grid gap-3 sm:grid-cols-2">
      {([
        { value: 'E' as const, title: 'Entrada', description: 'Adicionar produtos ao estoque', Icon: ArrowDownToLine },
        { value: 'S' as const, title: 'Saída', description: 'Retirar produtos do estoque', Icon: ArrowUpFromLine },
      ]).map(({ value: option, title, description, Icon }) => {
        const selected = value === option;
        const selectedStyle = option === 'E'
          ? 'border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200'
          : 'border-rose-500 bg-rose-50 text-rose-800 dark:bg-rose-900/30 dark:text-rose-200';
        return <label key={option} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-4 transition-colors focus-within:ring-2 focus-within:ring-indigo-500 ${selected ? selectedStyle : 'border-slate-200 text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:text-slate-200'} ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}>
          <input type="radio" name={name} value={option} checked={selected} onChange={() => onChange(option)} className="sr-only" />
          <Icon size={22} aria-hidden="true" />
          <span className="min-w-0 flex-1"><span className="block font-bold">{title}</span><span className="block text-xs">{description}</span></span>
          {selected && <Check size={18} aria-hidden="true" />}
        </label>;
      })}
    </div>
  </fieldset>;
}
