import Head from "next/head";
import Link from "next/link";
import { useEffect, useRef } from "react";

import { mountMap } from "../components/glp1-map/map";
import styles from "../components/glp1-map/map.module.css";

export default function Glp1MapPage() {
  const mapRoot = useRef(null);

  useEffect(() => mountMap(mapRoot.current), []);

  return (
    <>
      <Head>
        <title>Illicit GLP-1 movements — Peter Curry</title>
        <meta
          name="description"
          content="An interactive map of selected cross-border movements and seizures involving counterfeit or unauthorised GLP-1 products."
        />
      </Head>
      <p>
        <Link href="/projects">Projects</Link>
      </p>
      <header className="project-page-header">
        <h1>Illicit GLP-1 movements</h1>
        <p className="lead">
          Selected reports on counterfeit products and unauthorised imports from
          2023 to 2026.
        </p>
      </header>

      <section
        ref={mapRoot}
        className={styles.atlas}
        aria-label="GLP-1 map and reports"
      >
        <div className="key">
          <span>
            <i className="arrow" aria-hidden="true" />
            Reported movement
          </span>
          <span>
            <i className="pin" aria-hidden="true" />
            Incident with no traced route
          </span>
        </div>

        <div className="maparea">
          <svg
            id="glp-world"
            role="group"
            aria-label="World map of reported movements with a western Europe inset"
          />
          <div className="preview" hidden>
            <a target="_blank" rel="noopener noreferrer">
              <strong />
              <span className="text-small" />
              <span className="publisher text-small" />
            </a>
          </div>
        </div>
        <p className="note text-small">
          Arrows connect reported endpoints. The lines show approximate
          connections and carry no information about trade volume.
        </p>
        <div className="report">
          <label htmlFor="glp-case">
            Explore a report
            <select id="glp-case" />
          </label>
          <div aria-live="polite" className="facts">
            <div className="text-small" id="glp-when" />
            <h2 id="glp-what" />
            <div id="glp-evidence" />
            <div className="sources text-small" id="glp-links" />
          </div>
        </div>
        <noscript>
          Enable JavaScript to explore the map and its sources.
        </noscript>
      </section>
    </>
  );
}

Glp1MapPage.wideContent = true;
