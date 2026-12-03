import Link from 'next/link';
import { RegisterForm } from '@/components/auth/register-form';

export default function RegisterPage() {
  return (
    <main className="auth-page">
      <div className="auth-card">
        <Link href="/" className="auth-brand">
          WebIntent<span>OS</span>
        </Link>
        <h1>Create your account</h1>
        <p>Your account includes a separate business workspace.</p>
        <RegisterForm />
      </div>
    </main>
  );
}
