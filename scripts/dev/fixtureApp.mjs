// Tiny fixture app so the crawl -> app-map -> synthesize pipeline can be
// exercised end to end without touching anyone's real staging site.
import { createServer } from 'node:http';

const page = (title, body) => `<!doctype html><html><head><title>${title}</title></head>
<body><nav><a href="/">Home</a> <a href="/settings">Settings</a> <a href="/reports">Reports</a>
<a href="/admin">Admin</a> <a href="/logout">Log out</a></nav>${body}</body></html>`;

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const cookie = req.headers.cookie ?? '';
  const isMember = cookie.includes('sid=member');

  if (url.pathname === '/login') {
    if (req.method === 'POST') {
      res.writeHead(302, { 'Set-Cookie': 'sid=member; Path=/', Location: '/' });
      return res.end();
    }
    return send(res, 200, page('Sign in', `<h1>Sign in</h1>
      <form method="POST" action="/login"><label for="email">Email</label>
      <input id="email" name="email" type="email" required>
      <label for="password">Password</label>
      <input id="password" name="password" type="password" required>
      <button type="submit">Sign in</button></form>`));
  }

  if (url.pathname === '/admin') {
    if (!isMember) return send(res, 302, '', { Location: '/login' });
    return send(res, 403, page('Forbidden', '<h1>Forbidden</h1>'));
  }

  if (!isMember && url.pathname !== '/') return send(res, 302, '', { Location: '/login' });

  if (url.pathname === '/settings') {
    return send(res, 200, page('Settings', `<h1>Settings</h1>
      <form data-testid="profile-form" method="POST" action="/api/profile">
      <label for="name">Display name</label><input id="name" name="name" type="text" required>
      <label for="bio">Bio</label><textarea id="bio" name="bio"></textarea>
      <button type="submit" data-testid="save">Save changes</button></form>`));
  }
  if (url.pathname === '/reports') {
    return send(res, 200, page('Reports', `<h1>Reports</h1>
      <button data-testid="load-more">Load more</button>
      <form method="GET" action="/reports"><label for="q">Search</label>
      <input id="q" name="q" type="search"><button type="submit">Filter</button></form>`));
  }
  if (url.pathname === '/') {
    return send(res, 200, page('Home', '<h1>Dashboard</h1><p>Welcome.</p>'));
  }
  return send(res, 404, page('Not found', '<h1>Not found</h1>'));
});

function send(res, code, body, extra = {}) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', ...extra });
  res.end(body);
}

server.listen(4599, '127.0.0.1', () => console.log('fixture app on http://127.0.0.1:4599'));
