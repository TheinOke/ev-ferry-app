/** Displays the authorized company directory and company selection controls. */
import type { Company } from '../Models/Company';

interface CompaniesProps {
  companies: Company[] | null;
  allCompanies: boolean;
  heading?: string;
  selectedId: string;
  error: string;
  onSelect: (id: string) => void;
  onRetry: () => void;
}

/** Displays accessible companies and lets the user select a company scope or retry loading. */
export function Companies({ companies, allCompanies, heading = 'Companies', selectedId, error, onSelect, onRetry }: CompaniesProps) {
  return (
    <section className="workspace-panel dashboard-destination" aria-labelledby="companies-title">
      <h2 id="companies-title">{heading}</h2>
      {error ? <>
        <p className="form-error" role="alert">{error}</p>
        <button type="button" className="secondary-button mt-3" onClick={onRetry}>Try again</button>
      </> : !companies ? <p className="muted" role="status">Loading companies…</p>
        : companies.length === 0 ? <p className="muted">No companies are available.</p>
        : <div className="dashboard-company">
          <label htmlFor="dashboard-company">{allCompanies ? 'Select company' : 'Select assigned company'}</label>
          <select id="dashboard-company" value={selectedId} onChange={event => onSelect(event.target.value)}>
            {allCompanies && <option value="">All companies</option>}
            {companies.map(company => <option value={company.id} key={company.id}>{company.name}</option>)}
          </select>
        </div>}
    </section>
  );
}
