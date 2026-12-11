'use client';
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (<div className="center"><div className="auth" style={{ textAlign: 'center' }}>
    <h1>Something went wrong</h1>
    <p className="muted">That page could not be loaded. Nothing was changed. You can try again, or go back to your dashboard.</p>
    {error.digest && <p className="small muted">Reference: {error.digest}</p>}
    <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}><button onClick={() => reset()}>Try again</button><a className="btn alt" href="/">Go to my dashboard</a></div>
  </div></div>);
}
