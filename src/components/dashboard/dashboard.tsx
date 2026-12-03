import Link from 'next/link';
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
  UsersRound,
} from 'lucide-react';
import { ExecutionList } from '@/components/executions/execution-list';
import { IntentInput } from './intent-input';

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
    </aside>
  );
}

export function Dashboard() {
  return (
    <div className="app-shell">
      <Sidebar />
      <div className="main-column">
        <header className="topbar">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            <span>Workspace</span>
            <span className="breadcrumb-separator" aria-hidden="true">
              /
            </span>
            <strong aria-current="page">Overview</strong>
          </nav>
          <Link className="account-link" href="/sign-in">
            Account
          </Link>
        </header>
        <main className="main-content" id="main-content">
          <div className="page-heading">
            <h1>Welcome back</h1>
            <p>Manage your business operations through natural language.</p>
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
          <section className="activity-section" aria-labelledby="activity-title">
            <div className="activity-heading">
              <div>
                <h2 id="activity-title">Recent activity</h2>
                <p>Keep track of your latest requests and operations.</p>
              </div>
              <Link className="history-link" href="/executions">
                View execution history
              </Link>
            </div>
            <ExecutionList compact />
          </section>
        </main>
      </div>
    </div>
  );
}
