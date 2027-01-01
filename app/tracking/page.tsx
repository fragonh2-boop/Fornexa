import Link from "next/link";

export default function TrackingPage() {
  return (
    <main className="tracking-page">
      <header className="tracking-header">
        <Link href="/" className="auth-logo">FORNEXA</Link>
        <Link href="/login" className="tracking-session-link">Mi sesión</Link>
      </header>

      <section className="tracking-hero">
        <div>
          <span className="card-kicker">SEGUIMIENTO PÚBLICO · NO DISPONIBLE</span>
          <h1>El seguimiento público aún no está disponible.</h1>
          <p>Esta funcionalidad está en preparación. Aún no se pueden consultar expediciones mediante códigos, enlaces ni QR desde esta página.</p>
        </div>

        <div className="tracking-card">
          <h2>Consulta no habilitada</h2>
          <p>Esta pantalla no realiza búsquedas ni muestra el estado real de una expedición.</p>
          <p>Si ya tienes acceso a Fornexa, utiliza el enlace «Mi sesión».</p>
        </div>
      </section>

      <section className="tracking-preview">
        <div className="section-heading">
          <p className="eyebrow">Información pública prevista</p>
          <h2>Información prevista, todavía no disponible</h2>
        </div>
        <div className="metrics">
          <article><span>01</span><p>Estado actual y última actualización</p></article>
          <article><span>02</span><p>Origen, destino y fecha prevista</p></article>
          <article><span>03</span><p>Hitos de recogida, tránsito y entrega</p></article>
          <article><span>04</span><p>Incidencias comunicables y ePOD autorizado</p></article>
        </div>
      </section>
    </main>
  );
}
