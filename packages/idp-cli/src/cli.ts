#!/usr/bin/env node
/**
 * clawciam — IdP & branding & doctor CLI.
 *
 *   clawciam idp list
 *   clawciam idp add google --client-id ... --client-secret ...
 *   clawciam idp add apple  --client-id ... --team-id ... --key-id ... --private-key-path ./key.p8
 *   clawciam idp add saml   --metadata-url https://idp/metadata.xml --display-name "Acme SAML"
 *   clawciam idp remove <id|kind>
 *   clawciam idp attach <kind> --user-flow <name>
 *   clawciam doctor --config ./clawciam.config.json
 *
 * Auth: CLAWCIAM_GRAPH_TOKEN env var.
 */
import { promises as fs } from 'node:fs';
import { GraphClient, type IdpConfig, type ClawCiamConfig } from '@clawciam/core';
import { listIdps, addOrUpdateIdp, removeIdp } from '@clawciam/provisioner';
import { doctor } from '@clawciam/provisioner';

interface Args { _: string[]; flags: Record<string, string | true> }

function parse(argv: string[]): Args {
  const out: Args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out.flags[key] = true;
      else { out.flags[key] = next; i++; }
    } else out._.push(a);
  }
  return out;
}

function need(args: Args, name: string): string {
  const v = args.flags[name];
  if (typeof v !== 'string') {
    console.error(`error: --${name} required`);
    process.exit(2);
  }
  return v;
}

function getToken(): string {
  const t = process.env.CLAWCIAM_GRAPH_TOKEN;
  if (!t) {
    console.error('error: CLAWCIAM_GRAPH_TOKEN not set. Get one with:\n  az account get-access-token --resource https://graph.microsoft.com --query accessToken -o tsv');
    process.exit(2);
  }
  return t;
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<number> {
  const args = parse(argv);
  const cmd = args._[0];
  const sub = args._[1];

  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') { printHelp(); return 0; }

  if (cmd === 'idp') {
    const graph = new GraphClient({ accessToken: getToken() });

    if (sub === 'list') {
      const idps = await listIdps(graph);
      console.log(JSON.stringify(idps, null, 2));
      return 0;
    }

    if (sub === 'add') {
      const kind = args._[2];
      if (!kind) { console.error('error: clawciam idp add <kind>'); return 2; }
      const cfg = await buildIdpFromArgs(kind, args);
      const rec = await addOrUpdateIdp(graph, cfg);
      console.log(JSON.stringify({ ok: true, idp: rec }, null, 2));
      return 0;
    }

    if (sub === 'remove') {
      const target = args._[2];
      if (!target) { console.error('error: clawciam idp remove <id|kind>'); return 2; }
      const idps = await listIdps(graph);
      const match = idps.find((i) => i.id === target || i.kind === target);
      if (!match) { console.error(`error: no IdP matching "${target}"`); return 1; }
      await removeIdp(graph, match.id);
      console.log(JSON.stringify({ ok: true, removed: match }, null, 2));
      return 0;
    }

    console.error(`error: unknown idp subcommand: ${sub}`);
    return 2;
  }

  if (cmd === 'doctor') {
    const configPath = (typeof args.flags.config === 'string' ? args.flags.config : './clawciam.config.json');
    const cfg = JSON.parse(await fs.readFile(configPath, 'utf8')) as ClawCiamConfig;
    const graph = new GraphClient({ accessToken: getToken() });
    const report = await doctor(graph, cfg);
    console.log(JSON.stringify(report, null, 2));
    return report.ok ? 0 : 1;
  }

  console.error(`error: unknown command: ${cmd}`);
  return 2;
}

async function buildIdpFromArgs(kind: string, args: Args): Promise<IdpConfig> {
  switch (kind) {
    case 'google':
    case 'meta':
    case 'tiktok':
      return { kind: kind as 'google', clientId: need(args, 'client-id'), clientSecret: need(args, 'client-secret') };
    case 'apple': {
      const keyPath = need(args, 'private-key-path');
      const pem = await fs.readFile(keyPath, 'utf8');
      return { kind: 'apple', clientId: need(args, 'client-id'), teamId: need(args, 'team-id'), keyId: need(args, 'key-id'), privateKeyPem: pem };
    }
    case 'oidc':
      return {
        kind: 'oidc',
        displayName: need(args, 'display-name'),
        clientId: need(args, 'client-id'),
        clientSecret: need(args, 'client-secret'),
        metadataUrl: need(args, 'metadata-url'),
      };
    case 'saml':
      return { kind: 'saml', displayName: need(args, 'display-name'), metadataUrl: need(args, 'metadata-url') };
    default:
      console.error(`error: unsupported IdP kind: ${kind}`);
      process.exit(2);
  }
}

function printHelp(): void {
  console.log(`clawciam — Identity Provider & doctor CLI

Commands:
  idp list
  idp add <google|meta|tiktok> --client-id ... --client-secret ...
  idp add apple --client-id ... --team-id ... --key-id ... --private-key-path ./AuthKey.p8
  idp add oidc  --display-name ... --client-id ... --client-secret ... --metadata-url ...
  idp add saml  --display-name ... --metadata-url ...
  idp remove <id|kind>
  doctor --config ./clawciam.config.json

Auth: set CLAWCIAM_GRAPH_TOKEN to a Microsoft Graph access token (scope IdentityProvider.ReadWrite.All).
`);
}

if (process.argv[1] && process.argv[1].endsWith('cli.js')) {
  runCli().then((code) => process.exit(code)).catch((err) => {
    console.error(err.stack ?? err.message ?? String(err));
    process.exit(1);
  });
}
