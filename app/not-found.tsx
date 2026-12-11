export default function NotFound() {
  return (<div className="center"><div className="auth" style={{ textAlign: 'center' }}>
    <h1>Page not found</h1>
    <p className="muted">That page does not exist, or you do not have access to it.</p>
    <a className="btn" href="/">Go to my dashboard</a>
  </div></div>);
}
