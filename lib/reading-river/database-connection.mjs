import { checkServerIdentity } from "node:tls";
import pg from "pg";

const SCRAM_PLUS = "SCRAM-SHA-256-PLUS";

// pg 8.20 prefers SCRAM-PLUS when enabled, but ignores channel_binding=require.
// Stop an unbound login before sending credentials or handing a client to Prisma.
class ChannelBoundClient extends pg.Client {
  #channelBound = false;
  #rejected = false;

  constructor(config) {
    super(config);
    this.ssl.rejectUnauthorized = true;
    this.ssl.checkServerIdentity = (_servername, certificate) => checkServerIdentity(this.host, certificate);
  }

  #rejectUnboundAuthentication() {
    this.#rejected = true;
    this.connection.stream.destroy(new Error("Database authentication requires TLS channel binding."));
  }

  _handleAuthCleartextPassword() {
    this.#rejectUnboundAuthentication();
  }

  _handleAuthMD5Password() {
    this.#rejectUnboundAuthentication();
  }

  _handleAuthSASL(message) {
    if (this.#rejected || !message.mechanisms.includes(SCRAM_PLUS)) {
      return this.#rejectUnboundAuthentication();
    }
    super._handleAuthSASL(message);
  }

  _handleAuthSASLFinal(message) {
    const usedChannelBinding = this.saslSession?.mechanism === SCRAM_PLUS;
    super._handleAuthSASLFinal(message);
    this.#channelBound = usedChannelBinding && this.saslSession === null;
  }

  _handleReadyForQuery(message) {
    if (this.#rejected || !this.#channelBound) {
      return this.#rejectUnboundAuthentication();
    }
    super._handleReadyForQuery(message);
  }
}

/** @param {string} connectionString */
export function databaseConnectionOptions(connectionString) {
  const url = new URL(connectionString);
  const host = url.searchParams.get("host") ?? url.hostname;
  const isNeon = host.toLowerCase().endsWith(".neon.tech");

  if (!isNeon && url.searchParams.get("channel_binding") !== "require") {
    return { connectionString };
  }

  url.searchParams.set("sslmode", "verify-full");
  url.searchParams.set("channel_binding", "require");

  return {
    connectionString: url.href,
    enableChannelBinding: true,
    Client: ChannelBoundClient,
  };
}
