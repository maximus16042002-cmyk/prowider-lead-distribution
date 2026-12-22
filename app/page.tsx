import Link from "next/link";

export default function Home() {
  return (
    <div className="narrow">
      <h1>One enquiry, three providers</h1>
      <p className="lead">
        A customer sends an enquiry and Prowider passes it to three matching service providers straight away. This is a
        demo, so please use made-up details.
      </p>
      <ul className="links">
        <li>
          <Link href="/request-service">Request a service</Link>
          <span>The customer enquiry form.</span>
        </li>
        <li>
          <Link href="/dashboard">Provider dashboard</Link>
          <span>All eight providers, updating live as enquiries arrive.</span>
        </li>
        <li>
          <Link href="/test-tools">Test tools</Link>
          <span>Bulk leads, payment webhooks and retries. Needs a password.</span>
        </li>
      </ul>
    </div>
  );
}
