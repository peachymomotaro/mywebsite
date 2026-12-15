// @vitest-environment node
import { describe, expect, it } from "vitest";
import { databaseConnectionOptions } from "@/lib/reading-river/database-connection.mjs";

describe("database connection options", () => {
  it("requires verified TLS and channel binding for Neon", () => {
    const options = databaseConnectionOptions(
      "postgresql://user:password@ep-test-pooler.us-east-2.aws.neon.tech/app?sslmode=require&connect_timeout=10",
    );
    const url = new URL(options.connectionString);
    expect(url.searchParams.get("sslmode")).toBe("verify-full");
    expect(url.searchParams.get("channel_binding")).toBe("require");
    expect(url.searchParams.get("connect_timeout")).toBe("10");
    expect(options.enableChannelBinding).toBe(true);
    expect(options.Client).toBeDefined();
  });

  it("keeps the local development connection options", () => {
    const connectionString = "postgresql://user:password@localhost:5432/app";
    expect(databaseConnectionOptions(connectionString)).toEqual({ connectionString });
  });
});
