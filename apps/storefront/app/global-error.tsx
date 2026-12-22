'use client';

export default function GlobalError() {
  return (
    <html lang="en">
      <body style={{ padding: '2rem', fontFamily: 'sans-serif' }}>
        <h1>We couldn’t load this store</h1>
        <p>Please check the connection and try again.</p>
      </body>
    </html>
  );
}
