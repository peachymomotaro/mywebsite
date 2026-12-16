import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { GetServerSideProps } from "next";
import Head from "next/head";
import { useEffect, useRef, useState, type ReactNode } from "react";
import ThemeToggle from "../../components/ThemeToggle";
import {
  estimate, MAX_CAPACITY, type AssumptionKey, type Assumptions, type Field, type PrivateReference,
} from "../../lib/scale-model/model";
import styles from "../../styles/scale-model.module.css";

const ROBOTS = "noindex, nofollow, noarchive";
const PRESETS = [50, 200, 2000];
const QUICK_FIELDS = [
  ["active", "Daily active users (%)", 100],
  ["ordinary", "Typical searches / active day", 20],
  ["nodes", "Explore expansions / session", 150],
  ["worlds", "Fizz worlds / adopter / month", 10],
] as const;

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format;
const pounds = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format;
const GBP_PER_USD = 0.75;
const integer = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format;
const margin = (value: number | null) => value === null ? "—" : `${value.toFixed(1)}%`;
const peak = (result: ReturnType<typeof estimate>) =>
  `${result.capacity} CU${result.demand > MAX_CAPACITY ? " (capped)" : ""}`;

type Pair = [label: string, value: string];

export const getServerSideProps: GetServerSideProps<PrivateReference> = async ({ req, res }) => {
  res.setHeader("X-Robots-Tag", ROBOTS);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");

  if (process.env.NODE_ENV === "production") {
    const configured = process.env.SCALE_MODEL_PRIVATE_CONFIG;
    if (!configured) return { notFound: true };

    let privateConfig: { credentialDigest: string; reference: PrivateReference };
    try {
      privateConfig = JSON.parse(configured) as typeof privateConfig;
    } catch {
      return { notFound: true };
    }
    if (!privateConfig?.reference || !/^[a-f0-9]{64}$/.test(privateConfig.credentialDigest)) {
      return { notFound: true };
    }

    // Authorize every request, including Next's route data endpoint, before returning props.
    const credentials = /^Basic ([A-Za-z0-9+/]{1,128}={0,2})$/i.exec(req.headers.authorization ?? "")?.[1];
    const digest = credentials && createHash("sha256").update(Buffer.from(credentials, "base64")).digest();
    const expected = Buffer.from(privateConfig.credentialDigest, "hex");
    res.setHeader("Vary", "Authorization");
    if (!digest || !timingSafeEqual(digest, expected)) {
      res.statusCode = 401;
      res.setHeader("WWW-Authenticate", 'Basic realm="Lucid Dot scale model", charset="UTF-8"');
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end("Sign in to open the Lucid Dot scale model.");
      return { notFound: true };
    }
    return { props: privateConfig.reference };
  }

  const localAddress = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "");
  const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? "");
  if (process.env.NODE_ENV !== "development" || !localAddress || !localHost) {
    return { notFound: true };
  }

  try {
    const reference = await readFile(".env.scale-model.json", "utf8");
    return { props: JSON.parse(reference) as PrivateReference };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { notFound: true };
    throw error;
  }
};

function NumberField({ id, label, field, value, onChange, hideLabel, hint, rangeMax }: {
  id: string;
  label: string;
  field: Field;
  value: number;
  onChange: (value: number) => void;
  hideLabel?: boolean;
  hint?: string;
  rangeMax?: number;
}) {
  const [, , , min, max, step] = field;
  const [draft, setDraft] = useState<string | null>(null);
  const update = (raw: string) => {
    if (raw !== "" && Number.isFinite(Number(raw))) {
      onChange(Math.min(max, Math.max(min, Number(raw))));
    }
  };
  const hintId = hint ? `${id}-hint` : undefined;
  const isRange = rangeMax !== undefined;

  return (
    <div className={isRange ? styles.quickField : styles.field}>
      <label htmlFor={id} className={hideLabel ? styles.srOnly : undefined}>{label}</label>
      <input
        type="number"
        id={id}
        min={min}
        max={max}
        step={step}
        value={draft ?? value}
        aria-describedby={hintId}
        onChange={(event) => {
          setDraft(event.target.value);
          update(event.target.value);
        }}
        onBlur={() => setDraft(null)}
      />
      {isRange && (
        <input
          type="range"
          aria-label={`Adjust ${label.toLowerCase()}`}
          aria-describedby={hintId}
          min={min}
          max={Math.min(max, Math.max(rangeMax, Math.ceil((value - min) / step) * step + min))}
          step={step}
          value={value}
          onChange={(event) => update(event.target.value)}
        />
      )}
      {hint && <small id={hintId}>{hint}</small>}
    </div>
  );
}

function Presets({ users, select, includeUnits }: {
  users: number;
  select: (users: number) => void;
  includeUnits?: boolean;
}) {
  return PRESETS.map((preset) => (
    <button
      className="button button-small"
      type="button"
      aria-label={`${integer(preset)} registered users`}
      aria-pressed={users === preset}
      onClick={() => select(preset)}
      key={preset}
    >
      {integer(preset)}{includeUnits && " users"}
    </button>
  ));
}

function MetricList({ rows, className }: { rows: Pair[]; className: string }) {
  return <dl className={className}>{rows.map(([label, value]) => (
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
  ))}</dl>;
}

function Bar({ value, max }: { value: number; max: number }) {
  return <span className={styles.track} aria-hidden="true">
    <span style={{ width: `${value / max * 100}%` }} />
  </span>;
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="card"><h2>{title}</h2>{children}</section>;
}

export default function ScaleModel({ fields, answers, method }: PrivateReference) {
  const definitions = Object.values(fields).flat();
  const [defaults] = useState(() =>
    Object.fromEntries(definitions.map(([key, , initial]) => [key, initial])) as Assumptions,
  );
  const [values, setValues] = useState(defaults);
  const [details, setDetails] = useState(false);
  const [currency, setCurrency] = useState<"USD" | "GBP">("USD");
  const main = useRef<HTMLElement>(null);
  const infrastructure = useRef<HTMLDetailsElement>(null);
  const pendingNavigation = useRef(false);

  useEffect(() => {
    const onHashChange = (event: HashChangeEvent) => {
      const nextDetails = new URL(event.newURL).hash === "#details";
      pendingNavigation.current = nextDetails !== (new URL(event.oldURL).hash === "#details");
      setDetails(nextDetails);
    };
    setDetails(window.location.hash === "#details");
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    if (pendingNavigation.current) {
      pendingNavigation.current = false;
      main.current?.querySelector<HTMLElement>(details ? "#details-title" : "#overview-title")
        ?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }, [details]);

  const set = (key: AssumptionKey, value: number) =>
    setValues((current) => ({ ...current, [key]: value }));
  const select = (users: number) => set("users", users);
  const reset = () => setValues(defaults);
  const model = estimate(values);
  const scenarios = PRESETS.map((users) => ({ users, ...estimate({ ...values, users }) }));
  const techMax = Math.max(1, ...scenarios.map((scenario) => scenario.technology));
  const providerMax = Math.max(1, ...model.providers.map(([, cost]) => cost));
  const byKey = Object.fromEntries(definitions.map((field) => [field[0], field])) as Record<AssumptionKey, Field>;
  const money = (amount: number) => currency === "GBP" ? pounds(amount * GBP_PER_USD) : dollars(amount);
  const perUser = (users: number, amount: number) => users ? money(amount) : "—";

  const currencyControls = (
    <>
      <label className={styles.currencyControl}>Display currency
        <select value={currency} onChange={(event) => setCurrency(event.target.value === "GBP" ? "GBP" : "USD")}>
          <option value="USD">USD</option>
          <option value="GBP">GBP</option>
        </select>
      </label>
      <p className={styles.currencyNote}>Price and cost assumptions use USD because our tech stack bills in dollars.
        GBP uses an assumed rate of {pounds(GBP_PER_USD)} per US$1.</p>
    </>
  );

  const detailedFields = (group: Field[]) => <div className={styles.fields}>{group.map((field) => {
    const [key, label, , , , , hint] = field;
    return <NumberField key={key} id={`detail-${key}`} label={label} field={field}
      value={values[key]} onChange={(value) => set(key, value)} hint={hint} />;
  })}</div>;

  const secondary: Pair[] = [
    ["Monthly revenue", money(model.revenue)],
    ["Contribution margin", margin(model.margin)],
  ];
  const workload: Pair[] = [
    ["Weekday active users", integer(model.activeUsers)],
    ["Searches / month", integer(model.searches)],
    ["Advanced uncached searches", integer(model.advancedSearches)],
    ["Explore expansions / month", integer(model.expansions)],
    ["Tracked topics", integer(model.topics)],
    ["World equivalents / month", integer(model.worlds)],
    ["Emails / month", integer(model.emails)],
    ["Projected Neon storage", `${model.storage.toFixed(2)} GB`],
    ["Weekday peak allocated capacity", `${model.capacity} CU`],
    ["Target peak CPU requirement", `${model.demand.toFixed(2)} CU`],
    ["Neon CU-hours / month", integer(model.cuHours)],
    ["Actions minutes / month", integer(model.actionsMinutes)],
  ];
  const comparison: [string, (scenario: typeof scenarios[number]) => string][] = [
    ["Active / weekday", (scenario) => integer(scenario.activeUsers)],
    ["Peak CU", peak],
    ["Neon compute", (scenario) => money(scenario.neonCompute)],
    ["Technology / month", (scenario) => money(scenario.technology)],
    ["Cost / user", (scenario) => money(scenario.perUser)],
    ["Revenue", (scenario) => money(scenario.revenue)],
    ["Contribution margin", (scenario) => margin(scenario.margin)],
  ];

  return (
    <>
      <Head>
        <title>Economics of scale — Peter Curry</title>
        <meta name="robots" content={ROBOTS} />
      </Head>
      <a className="skip-link" href={details ? "#details-title" : "#overview-title"}
        onClick={(event) => {
          event.preventDefault();
          main.current?.querySelector<HTMLElement>(event.currentTarget.hash)?.focus();
        }}>Skip to content</a>
      <main className={styles.page} ref={main}>
        <header className={styles.header}>
          <span className="nav-title">Lucid Dot</span>
          <nav aria-label="Calculator views">
            <a href="#overview" aria-current={details ? undefined : "page"}>Overview</a>
            <a href="#details" aria-current={details ? "page" : undefined}>Fine-tune assumptions</a>
          </nav>
          <ThemeToggle />
        </header>

        <section aria-labelledby="overview-title" hidden={details}>
          <div className={styles.heading}>
            <div>
              <h1 id="overview-title" tabIndex={-1}>Economics of scale</h1>
              <p>What will it cost to run the Scanner and the Fizz as we grow?</p>
            </div>
            {currencyControls}
          </div>
          <div className={styles.overview}>
            <section className={`card ${styles.controls}`} aria-labelledby="usage-title">
              <div className={styles.rowHeading}>
                <h2 id="usage-title">Adjust usage</h2>
                <button type="button" className={styles.textButton} onClick={reset}>Reset</button>
              </div>
              <div className={styles.priceControl}>
                <NumberField id="quick-price" label="Monthly price per paying user (USD)" field={byKey.price}
                  value={values.price} onChange={(value) => set("price", value)} />
              </div>
              <div role="group" aria-labelledby="registered-users">
                <div id="registered-users" className={styles.fieldTitle}>Registered users</div>
                <div className={styles.presets}>
                  <Presets users={values.users} select={select} />
                  <NumberField id="quick-users" label="Custom registered user count" field={byKey.users}
                    value={values.users} onChange={select} hideLabel />
                </div>
              </div>

              <div className={styles.quickFields}>
                {QUICK_FIELDS.map(([key, label, rangeMax]) => (
                  <NumberField key={key} id={`quick-${key}`} label={label} field={byKey[key]}
                    value={values[key]} onChange={(value) => set(key, value)} rangeMax={rangeMax}
                    hint={key === "worlds" ? `Estimated adoption is ${values.fizzAdopt}% of registered users`
                      : byKey[key][6]} />
                ))}
              </div>
              <details className={styles.revenueDrawer}>
                <summary>More revenue assumptions <small>{values.paid}% paying</small></summary>
                <div className={styles.fields}>
                  {(["paid", "extra", "fizzPrice"] as const).map((key) => (
                    <NumberField key={key} id={`quick-${key}`} label={byKey[key][1]} field={byKey[key]}
                      value={values[key]} onChange={(value) => set(key, value)} />
                  ))}
                </div>
              </details>
              <a href="#details" className={styles.fineLink}>Fine-tune all assumptions</a>
            </section>

            <section className={styles.results} aria-label="Estimated monthly economics">
              <div className={`card ${styles.total}`}>
                <div className={styles.rowHeading}>
                  <h2>Estimated monthly technology cost</h2>
                  <small>{integer(values.users)} registered</small>
                </div>
                <output className={styles.totalValue} aria-label="Estimated monthly technology cost">
                  {money(model.technology)}
                </output>
                <div className={styles.rowHeading}>
                  <small><strong>{perUser(values.users, model.perUser)}</strong> per registered user</small>
                  <small>Estimated Neon peak <strong>{peak(model)}</strong></small>
                </div>
                {model.demand > MAX_CAPACITY && (
                  <p className={styles.warning} role="status">Estimated demand exceeds 8 CU. The model caps the bill at 8 CU, so capacity may fall short.</p>
                )}
              </div>
              <MetricList rows={secondary} className={`card ${styles.metrics}`} />
              <section className="card">
                <div className={styles.rowHeading}>
                  <h2>Cost as we scale</h2>
                  <small>Same usage assumptions</small>
                </div>
                <ul className={styles.scaleList}>
                  {scenarios.map((scenario) => (
                    <li key={scenario.users} aria-current={scenario.users === values.users ? "true" : undefined}>
                      <span>{integer(scenario.users)}<span className={styles.srOnly}> registered users</span></span>
                      <Bar value={scenario.technology} max={techMax} />
                      <span className={styles.scenarioCost}>{money(scenario.technology)}
                        <small>{money(scenario.perUser)} / user</small>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            </section>
          </div>
          <p className={styles.footnote}>Internal planning only. These figures are illustrative monthly estimates.
            The Neon estimate models CPU only. <a href="#details">View provider rates and methodology.</a></p>
        </section>

        <section aria-labelledby="details-title" hidden={!details}>
          <div className={styles.heading}>
            <div>
              <h1 id="details-title" tabIndex={-1}>Fine-tune assumptions</h1>
              <p>Adjust the underlying economics for the Scanner and the Fizz. Changes also update the overview.</p>
            </div>
            {currencyControls}
          </div>
          <div className={styles.detailActions} role="group" aria-label="Registered user presets">
            <Presets users={values.users} select={select} includeUnits />
            <button type="button" className={styles.textButton} onClick={reset}>Reset assumptions</button>
            <button type="button" className={styles.textButton} aria-controls="provider-rates" onClick={() => {
              if (infrastructure.current) {
                infrastructure.current.open = true;
                infrastructure.current.querySelector("summary")?.focus();
              }
            }}>Edit provider rates</button>
            <a href="#overview">Back to overview</a>
          </div>
          <div className={styles.detailGrid}>
            <div className={styles.stack}>
              <Panel title="Customer behaviour">{detailedFields(fields.behaviour)}</Panel>
              <Panel title="Explore & Fizz">{detailedFields(fields.engagement)}</Panel>
              <Panel title="Revenue">{detailedFields(fields.revenue)}</Panel>
              <details id="provider-rates" className="card" ref={infrastructure}>
                <summary>Infrastructure &amp; uncertain unit costs</summary>
                <p className={styles.footnote}>Provisional values are illustrative sensitivity inputs. Adjust them before treating the model as a budget.</p>
                <h3>Neon &amp; corpus</h3>{detailedFields(fields.neon)}
                <h3>Shared hosting and ingestion</h3>{detailedFields(fields.hosting)}
                <h3>Usage-based services</h3>{detailedFields(fields.variable)}
              </details>
            </div>
            <div className={styles.stack}>
              <Panel title="Monthly economics">
                <MetricList className={styles.metrics} rows={[
                  ["Technology cost / month", money(model.technology)],
                  ["Cost / registered user", perUser(values.users, model.perUser)],
                  ...secondary,
                ]} />
                <p className={styles.warning} role="status">{model.demand > MAX_CAPACITY
                  ? `Estimated peak need of ${model.demand.toFixed(2)} CU exceeds 8 CU. The model caps the bill at 8 CU, so capacity may fall short.`
                  : model.demand > 4
                    ? "Estimated peak requirement is approaching the 8 CU limit."
                    : "The estimate models CPU only. Actual autoscaling thresholds require measurement."}</p>
                <h3>Where the money goes</h3>
                <dl className={styles.lineItems}>
                  {model.providers.map(([label, cost]) => (
                    <div key={label}><dt>{label}</dt><dd>{money(cost)}</dd>
                      <Bar value={cost} max={providerMax} />
                    </div>
                  ))}
                </dl>
                <MetricList className={styles.lineItems} rows={[
                  ["Payment fees (excluded from technology costs)", money(model.fees)],
                  ["Monthly contribution after fees", money(model.contribution)],
                ]} />
                <h3>Workload</h3>
                <MetricList rows={workload} className={styles.lineItems} />
              </Panel>
              <Panel title="Compare at the same assumptions">
                <table className={styles.comparison} aria-label="Monthly estimates by registered user count">
                  <thead><tr><th scope="col">Registered users</th>{PRESETS.map((users) => (
                    <th key={users} scope="col">{integer(users)}</th>
                  ))}</tr></thead>
                  <tbody>{comparison.map(([label, format]) => (
                    <tr key={label}><th scope="row">{label}</th>{scenarios.map((scenario) => (
                      <td key={scenario.users}>{format(scenario)}</td>
                    ))}</tr>
                  ))}</tbody>
                </table>
                <p className={styles.footnote}>Only registered user count changes between columns. Corpus growth and pricing remain identical.</p>
              </Panel>
            </div>
          </div>
          <div className={styles.stack}>
            <details className="card">
              <summary>Original assumptions — Peter’s 20 answers</summary>
              <p className={styles.footnote}>Answers supplied 15 December 2026. Uncertain quantities are editable above.</p>
              <ol>{answers.map(([question, answer]) => (
                <li key={question}><strong>{question}</strong><p>{answer}</p></li>
              ))}</ol>
            </details>
            <details className="card">
              <summary>Method, evidence and exclusions</summary>
              {method.map((paragraph) => (
                <p key={paragraph[0].text}>{paragraph.map(({ text, bold, href }) => {
                  if (href) return <a key={href} href={href}>{text}</a>;
                  return bold ? <strong key={text}>{text}</strong> : text;
                })}</p>
              ))}
            </details>
          </div>
        </section>
      </main>
    </>
  );
}

ScaleModel.hideSiteLayout = true;
