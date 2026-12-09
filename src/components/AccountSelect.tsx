import { useDirectory } from '../lib/directory';

/** Account picker with the house account first and merchants grouped below. */
export function AccountSelect({
  id,
  value,
  onChange,
  allLabel,
  includeHouse = true,
  disabled,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  allLabel?: string;
  includeHouse?: boolean;
  disabled?: boolean;
}) {
  const directory = useDirectory();
  return (
    <select id={id} value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled || directory.loading}>
      {allLabel !== undefined && <option value="">{allLabel}</option>}
      {includeHouse && directory.house && (
        <optgroup label="House">
          <option value={directory.house.id}>{directory.house.account_name} (house)</option>
        </optgroup>
      )}
      <optgroup label="Merchant sub-accounts">
        {directory.merchants.map((account) => (
          <option key={account.id} value={account.id}>
            {account.account_name}
            {account.your_reference ? ` · ${account.your_reference}` : ` · ${account.short_reference}`}
          </option>
        ))}
      </optgroup>
    </select>
  );
}
