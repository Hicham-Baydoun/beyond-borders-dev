// Stand-in for pages whose module is not built yet. Each route names the Jira ticket that will replace it.
import { Button, EmptyState } from '../components/ui';
import { tx } from '../lib/text.js';

export default function ComingSoon({ title, ticket }) {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
      <EmptyState
        icon="🛠️"
        title={tx('This page is being built')}
        action={<Button to="/" variant="secondary">{tx('Back to home')}</Button>}
      >
        {ticket ? tx('It is tracked in Jira as {{ticket}}.', { ticket }) : tx('Check back soon.')}
      </EmptyState>
    </div>
  );
}
