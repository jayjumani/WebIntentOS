import Link from 'next/link';
import { GenericDatasetManager } from '@/components/dataset/generic-dataset-manager';
import {
  Boxes,
  CreditCard,
  FileClock,
  LayoutDashboard,
  Package,
  Settings2,
  ShoppingBag,
  Sparkles,
  Truck,
  UploadCloud,
  UsersRound,
} from 'lucide-react';
import { ExecutionList } from '@/components/executions/execution-list';
import { IntentInput } from './intent-input';
import { CommerceOnly, SelectedAnalytics } from './selected-analytics';

const navigation = [
  { label: 'Overview', icon: LayoutDashboard, active: true },
  { label: 'Orders', icon: ShoppingBag },
  { label: 'Products', icon: Package },
  { label: 'Customers', icon: UsersRound },
  { label: 'Payments', icon: CreditCard },
  { label: 'Inventory', icon: Boxes },
  { label: 'Shipments', icon: Truck },
];

function Sidebar() {
  return (
    <aside className="sidebar" aria-label="Main navigation">
      <Link className="brand" href="/" aria-label="WebIntentOS home">
        <span className="brand-mark" aria-hidden="true">
          W
        </span>
        <span className="brand-text">
          WebIntent<span>OS</span>
        </span>
      </Link>
      <div className="nav-caption">WORKSPACE</div>
      <nav aria-label="Workspace">
        {navigation.map(({ label, icon: Icon, active }) =>
          active ? (
            <Link
              key={label}
              href="/"
              className="nav-item active"
              aria-current="page"
              aria-label={label}
            >
              <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
              <span>{label}</span>
            </Link>
          ) : (
            <button
              key={label}
              className="nav-item"
              disabled
              title={`${label} is not available yet`}
              aria-label={label}
            >
              <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ),
        )}
      </nav>
      <div className="nav-caption tools-caption">MANAGE</div>
      <nav aria-label="Management">
        <Link className="nav-item" href="/dataset" aria-label="Import data">
          <UploadCloud size={18} strokeWidth={1.8} aria-hidden="true" />
          <span>Import data</span>
        </Link>
        <Link className="nav-item" href="/executions" aria-label="Execution History">
          <FileClock size={18} strokeWidth={1.8} aria-hidden="true" />
          <span>Execution History</span>
        </Link>
        <button
          className="nav-item"
          disabled
          title="Settings are not available yet"
          aria-label="Settings"
        >
          <Settings2 size={18} strokeWidth={1.8} aria-hidden="true" />
          <span>Settings</span>
        </button>
      </nav>
      <div className="sidebar-footer">
        <span className="workspace-mark">W</span>
        <div>
          <strong>My workspace</strong>
          <small>Business analytics</small>
        </div>
      </div>
    </aside>
  );
}

export function Dashboard() {
  return (
    <div className="app-shell">
      <Sidebar />
      <div className="main-column">
        <header className="topbar">
          <div className="workspace-label">
            <span className="workspace-dot" aria-hidden="true" /> My workspace{' '}
            <span className="workspace-caption"> / Overview</span>
          </div>
          <Link className="account-link" href="/sign-in">
            Account
          </Link>
        </header>
        <main className="main-content" id="main-content">
          <div className="page-heading">
            <div>
              <h1>Welcome back</h1>
              <p>Your workspace at a glance.</p>
            </div>
            <Link className="dashboard-import-link" href="/dataset">
              <UploadCloud size={17} aria-hidden="true" /> Import data
            </Link>
          </div>
          <SelectedAnalytics />
          <div className="dashboard-lower">
            <section className="activity-section" aria-labelledby="activity-title">
              <div className="activity-heading">
                <div>
                  <span className="section-kicker">YOUR WORKSPACE</span>
                  <h2 id="activity-title">Recent activity</h2>
                  <p>Keep track of your latest requests and operations.</p>
                </div>
                <Link className="history-link" href="/executions">
                  View execution history →
                </Link>
              </div>
              <ExecutionList compact />
            </section>
            <section className="import-card">
              <div className="import-card-icon">
                <UploadCloud size={24} aria-hidden="true" />
              </div>
              <span className="section-kicker">YOUR DATA</span>
              <h2>Bring your data together</h2>
              <p>Upload a business dataset, or import order items for commerce analytics.</p>
              <GenericDatasetManager compact />
              <Link href="/dataset" className="import-card-link">
                Open business data <span aria-hidden="true">→</span>
              </Link>
              <small>CSV · up to 1 MiB and 10,000 rows</small>
            </section>
          </div>
          <CommerceOnly>
            <div className="legacy-workflow-label">
              <span className="section-kicker">ORDERS &amp; PAYMENTS</span>
              <p>
                For datasets with payment records, use the existing pending-payment workflow below.
              </p>
            </div>
            <section className="intent-card" aria-labelledby="intent-title">
              <div className="intent-heading">
                <div className="intent-logo" aria-hidden="true">
                  <Sparkles size={19} />
                </div>
                <div>
                  <h2 id="intent-title">What would you like to do?</h2>
                  <p>
                    Describe your goal. WebIntentOS will interpret, validate and prepare the right
                    actions.
                  </p>
                </div>
              </div>
              <IntentInput />
            </section>
          </CommerceOnly>
        </main>
      </div>
    </div>
  );
}
