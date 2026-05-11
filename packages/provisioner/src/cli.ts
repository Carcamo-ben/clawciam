#!/usr/bin/env node
/**
 * @clawciam/provisioner CLI.
 *
 *   clawciam-provisioner init --retailer "Lulu Bridal" --tenant-id <guid> --tenant-domain lulu.ciamlogin.com \
 *                             --redirect-uri https://lulu.com/auth/callback \
 *                             [--idp google:CLIENT_ID:CLIENT_SECRET]
 *
 *   clawciam-provisioner doctor --config ./clawciam.config.json
 *
 * Auth: provide CLAWCIAM_GRAPH_TOKEN env var. (Get it locally via
 *   `az account get-access-token --resource https://graph.microsoft.com --query accessToken -o tsv`.)
 *
 * Future: `--device-code` flag will run an interactive device-code flow via msal-node.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { provisionTenant } from './provision.js';
import { doctor } from './doctor.js';
import { GraphClient } from '@clawciam/core';
import type { IdpConfig, ClawCiamConfig } from '@clawciam/core';

interface ParsedArgs { _: string[]; flags: Record<string, string | string[] | true> }

function parseArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        out.flags[key] = true;
      } else {
        const cur = out.flags[key];
        if (cur === undefined) out.flags[key] = next;
        else if (Array.isArray(cur)) cur.push(next);
        else out.flags[key] = [cur as string, next];
        i++;
      }
    } else {
      out._.push(a);
    }
  }
  return out;
}

function flagStr(args: ParsedArgs, name: string, required = false): string | undefined {
  const v = args.flags[name];
  if (v === undefined || v === true) {
    if (required) die(`--${name} required`);
    return undefined;
  }
  return Array.isArray(v) ? v[0] : v;
}
function flagArr(args: ParsedArgs, name: string): string[] {
  const v = args.flags[name];
  if (v === undefined || v === true) return [];
  return Array.isArray(v) ? v : [v];
}

function die(msg: string): never {
  console.error(`error: ${msg}`);
  process.exit(2);
}

function parseIdp(spec: string): IdpConfig {
  const [kind, ...rest] = spec.split(':');
  if (!kind) die(`bad --idp value: ${spec}`);
  switch (kind) {
    case 'google':
    case 'meta':
    case 'tiktok': {
      const [clientId, clientSecret] = rest;
      if (!clientId || !clientSecret) die(`--idp ${kind}:<clientId>:<clientSecret>`);
      return { kind: kind as 'google', clientId, clientSecret };
    }
    case 'apple': {
      const [clientId, teamId, keyId, privateKeyPath] = rest;
      if (!clientId || !teamId || !keyId || !privateKeyPath) die('--idp apple:<clientId>:<teamId>:<keyId>:<privateKeyPath>');
      return { kind: 'apple', clientId, teamId, keyId, privateKeyPem: '' /* read async below */ };
    }
    default: die(`Unsupported --idp kind: ${kind} (try google|meta|tiktok|apple)`);
  }
}

async function loadIdpsFromArgs(args: ParsedArgs): Promise<IdpConfig[]> {
  const specs = flagArr(args, 'idp');
  const out: IdpConfig[] = [];
  for (const s of specs) {
    const idp = parseIdp(s);
    if (idp.kind === 'apple') {
      const [, , , , keyPath] = s.split(':');
      idp.privateKeyPem = await fs.readFile(keyPath!, 'utf8');
    }
    out.push(idp);
  }
  return out;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];

  const token = process.env.CLAWCIAM_GRAPH_TOKEN;
  if (!token && cmd !== 'help' && cmd !== '--help' && cmd !== undefined) {
    die('Set CLAWCIAM_GRAPH_TOKEN env var (run `az account get-access-token --resource https://graph.microsoft.com --query accessToken -o tsv`).');
  }

  switch (cmd) {
    case 'init': {
      const retailer = flagStr(args, 'retailer', true)!;
      const tenantId = flagStr(args, 'tenant-id', true)!;
      const tenantDomain = flagStr(args, 'tenant-domain', true)!;
      const redirectUris = flagArr(args, 'redirect-uri');
      if (!redirectUris.length) die('--redirect-uri required (repeatable)');
      const idps = await loadIdpsFromArgs(args);
      const result = await provisionTenant({
        retailerName: retailer,
        tenantId, tenantDomain, redirectUris, idps,
        graph: { accessToken: token! },
        retailerId: flagStr(args, 'retailer-id'),
        userFlowName: flagStr(args, 'user-flow') ?? 'SignUpOrSignIn',
      });
      console.log(JSON.stringify({ ok: true, config: result.config, warnings: result.warnings }, null, 2));
      break;
    }
    case 'doctor': {
      const configPath = flagStr(args, 'config') ?? './clawciam.config.json';
      const cfg = JSON.parse(await fs.readFile(path.resolve(configPath), 'utf8')) as ClawCiamConfig;
      const graph = new GraphClient({ accessToken: token! });
      const report = await doctor(graph, cfg);
      console.log(JSON.stringify(report, null, 2));
      process.exit(report.ok ? 0 : 1);
      break;
    }
    case undefined:
    case 'help':
    case '--help': {
      console.log(`clawciam-provisioner — CIAM provisioning CLI

Commands:
  init    Provision (idempotent) a CIAM tenant configuration
  doctor  Diagnose an existing tenant against a clawciam.config.json

Examples:
  clawciam-provisioner init \\
    --retailer "Lulu Bridal" \\
    --tenant-id b5fe68a5-4bbd-4616-9aee-75d5fe33a049 \\
    --tenant-domain lulu.ciamlogin.com \\
    --redirect-uri https://lulu.com/auth/callback \\
    --redirect-uri http://localhost:8001/auth/callback \\
    --idp google:CLIENT_ID:CLIENT_SECRET

  clawciam-provisioner doctor --config ./clawciam.config.json

Auth:
  Set CLAWCIAM_GRAPH_TOKEN to a Microsoft Graph access token. Get one with:
    az account get-access-token --resource https://graph.microsoft.com --query accessToken -o tsv
`);
      break;
    }
    default:
      die(`Unknown command: ${cmd}`);
  }
}

main().catch((err) => {
  console.error(err.stack ?? err.message ?? String(err));
  process.exit(1);
});
