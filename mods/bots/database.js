import { checking, exec } from "herdr";
import { botsRoot } from "./team.js";

const schema = `
  create table if not exists bots (name text primary key, agent text not null);
  create table if not exists rooms (name text primary key, created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create table if not exists room_members (room text not null, bot text not null, primary key (room, bot));
  create table if not exists room_messages (id integer primary key, room text not null, sender text not null, text text not null,
    depth integer not null, created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create table if not exists room_deliveries (id integer primary key, room text not null, bot text not null, message_id integer not null,
    state text not null, sent_at text);
  create table if not exists bot_switches (id integer primary key, bot text not null, previous text not null, agent text not null,
    created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create table if not exists bot_profiles (bot text primary key, role text, description text, reports_to text, color text, body text, extra text);
  create table if not exists bot_models (bot text not null, agent text not null, model text not null, effort text not null, label text not null, primary key (bot, agent));`;

function quoted(value) {
  const hexadecimal = encodeURIComponent(value).replace(/%([0-9A-F]{2})|(.)/g, (_match, code, letter) => code ?? letter.charCodeAt(0).toString(16).padStart(2, "0"));
  return `cast(x'${hexadecimal}' as text)`;
}

async function runStatement(options, path, parts, values) {
  const statement = String.raw({ raw: parts }, ...values.map(quoted));
  const result = await exec("sqlite3", ["-json", ...options, path, statement]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return JSON.parse(result.stdout || "[]");
}

export const query = (parts, ...values) => runStatement(["-cmd", ".timeout 2000", "-cmd", schema], checking() ? ":memory:" : `${botsRoot()}/bots.db`, parts, values);

export const readFrom = (path) => (parts, ...values) => runStatement(["-readonly", "-cmd", ".timeout 2000"], path, parts, values);
