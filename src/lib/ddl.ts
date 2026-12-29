import { pkFields, tableById } from "./logical";
import type { Dialect, ForeignKey, LogicalModel, PhysicalOptions, RefAction, Table } from "./types";

export const DIALECTS: { id: Dialect; label: string }[] = [
  { id: "postgresql", label: "PostgreSQL" },
  { id: "mysql", label: "MySQL / MariaDB" },
  { id: "sqlserver", label: "SQL Server" },
  { id: "oracle", label: "Oracle" },
  { id: "sqlite", label: "SQLite" },
  { id: "ansi", label: "SQL ANSI" },
];

export const defaultPhysical = (): PhysicalOptions => ({
  dialect: "postgresql", schema: "", prefix: "", drop: false, comments: true, quoteAll: false, fkInline: false,
});

const RESERVED = new Set(
  ("ADD ALL ALTER ANALYSE ANALYZE AND ANY ARRAY AS ASC AUTHORIZATION BACKUP BEGIN BETWEEN BLOB BOTH BY CALL CASCADE CASE CAST CHANGE CHAR CHECK " +
    "CLUSTER COLLATE COLUMN COMMENT COMMIT CONDITION CONNECT CONSTRAINT CREATE CROSS CURRENT CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP " +
    "CURRENT_USER CURSOR DATABASE DATE DECIMAL DECLARE DEFAULT DELETE DESC DESCRIBE DISTINCT DIV DO DROP EACH ELSE END ESCAPE EXCEPT " +
    "EXCLUSIVE EXEC EXECUTE EXISTS EXIT FETCH FILE FLOAT FOR FOREIGN FROM FULL FUNCTION GRANT GROUP GROUPS HAVING IDENTIFIED IDENTITY IF " +
    "IMMEDIATE IN INCREMENT INDEX INITIAL INNER INSERT INT INTEGER INTERSECT INTERVAL INTO IS JOIN KEY KEYS KILL LATERAL LEADING LEAVE LEFT " +
    "LEVEL LIKE LIMIT LOCK LONG LOOP MATCH MERGE MINUS MODE NATURAL NOT NULL NUMBER NUMERIC OF OFF OFFSET ON ONLINE OPEN OPTION OR ORDER " +
    "OUTER OVER PARTITION PERCENT PLAN PLACING PRIMARY PRIOR PROCEDURE PUBLIC RANGE RANK READ REAL REFERENCES RENAME REPLACE RESOURCE " +
    "RESTRICT RETURN RETURNING REVOKE RIGHT ROLLBACK ROW ROWS RULE SCHEMA SELECT SESSION SESSION_USER SET SHARE SIZE SOME START SYSTEM " +
    "TABLE THEN TO TOP TRAILING TRANSACTION TRIGGER TRUE FALSE UID UNION UNIQUE UPDATE USAGE USE USER USING VALIDATE VALUES VARCHAR VIEW " +
    "WHEN WHERE WHILE WINDOW WITH WRITE").split(" "),
);

const LIMIT: Record<Dialect, number> = { postgresql: 63, mysql: 64, sqlserver: 128, oracle: 128, sqlite: 128, ansi: 128 };

/** Traduz os tipos genéricos do modelo lógico; o que não for conhecido passa como foi escrito. */
export function mapType(type: string, d: Dialect): string {
  // "VARCHAR()" (tamanho em branco) equivale a "VARCHAR".
  const m = /^\s*([A-Za-z ]+?)\s*(\(.*\))?\s*$/.exec(type.replace(/\(\s*\)/, ""));
  if (!m) return type.trim() || "VARCHAR(255)";
  const base = m[1].toUpperCase().replace(/\s+/g, " ");
  const size = m[2] ?? "";
  const pick = (map: Partial<Record<Dialect, string>>, other: string) => map[d] ?? other;
  switch (base) {
    case "INT": case "INTEGER":
      return pick({ postgresql: "INTEGER", sqlite: "INTEGER", oracle: "NUMBER(10)", ansi: "INTEGER" }, "INT");
    case "BIGINT": return pick({ oracle: "NUMBER(19)", sqlite: "INTEGER" }, "BIGINT");
    case "SMALLINT": return pick({ oracle: "NUMBER(5)", sqlite: "INTEGER" }, "SMALLINT");
    case "TINYINT": return pick({ postgresql: "SMALLINT", oracle: "NUMBER(3)", sqlite: "INTEGER", ansi: "SMALLINT" }, "TINYINT");
    case "DECIMAL": case "NUMERIC": return pick({ oracle: `NUMBER${size}`, sqlite: `NUMERIC${size}` }, `${base}${size}`);
    case "REAL": return pick({ oracle: "BINARY_FLOAT", mysql: "FLOAT" }, "REAL");
    case "FLOAT": return pick({ postgresql: "REAL", oracle: "BINARY_FLOAT", sqlite: "REAL" }, `FLOAT${size}`);
    case "DOUBLE": case "DOUBLE PRECISION":
      return pick({ mysql: "DOUBLE", sqlserver: "FLOAT", oracle: "BINARY_DOUBLE", sqlite: "REAL" }, "DOUBLE PRECISION");
    case "BOOLEAN": case "BOOL": return pick({ sqlserver: "BIT", oracle: "NUMBER(1)" }, "BOOLEAN");
    case "VARCHAR": case "VARCHAR2": case "NVARCHAR": {
      const len = size || "(255)";
      return pick({ oracle: `VARCHAR2${len}` }, `${base === "NVARCHAR" && d === "sqlserver" ? "NVARCHAR" : "VARCHAR"}${len}`);
    }
    case "TEXT": case "CLOB": return pick({ sqlserver: "VARCHAR(MAX)", oracle: "CLOB", ansi: "CLOB" }, "TEXT");
    case "TIME": return pick({ oracle: "INTERVAL DAY TO SECOND" }, `TIME${size}`);
    case "TIMESTAMP": case "DATETIME":
      return pick({ mysql: "DATETIME", sqlserver: "DATETIME2" }, `TIMESTAMP${size}`);
    case "BLOB": case "BYTEA": return pick({ postgresql: "BYTEA", sqlserver: "VARBINARY(MAX)" }, "BLOB");
    case "UUID": return pick({ postgresql: "UUID", sqlserver: "UNIQUEIDENTIFIER", oracle: "RAW(16)" }, "CHAR(36)");
    case "JSON": return pick({ postgresql: "JSONB", sqlserver: "NVARCHAR(MAX)", oracle: "CLOB", sqlite: "TEXT", ansi: "CLOB" }, "JSON");
    default: return type.trim();
  }
}

function mapDefault(value: string, type: string, d: Dialect): string {
  const v = value.trim();
  const isBool = /^BOOL(EAN)?$/i.test(type.trim());
  if (isBool && (d === "sqlserver" || d === "oracle")) return /^(true|1)$/i.test(v) ? "1" : /^(false|0)$/i.test(v) ? "0" : v;
  if (/^now\(\)$/i.test(v)) return "CURRENT_TIMESTAMP";
  return v;
}

/** O que cada SGBD aceita em ON DELETE / ON UPDATE. `null` = omitir com aviso. */
function mapAction(a: RefAction, event: "DELETE" | "UPDATE", d: Dialect): RefAction | null {
  if (!a) return "";
  if (d === "oracle") {
    if (event === "DELETE" && (a === "CASCADE" || a === "SET NULL")) return a;
    return a === "NO ACTION" || a === "RESTRICT" ? "" : null; // o padrão do Oracle já é NO ACTION
  }
  if (d === "sqlserver" && a === "RESTRICT") return "NO ACTION";
  if (d === "mysql" && a === "SET DEFAULT") return null;
  return a;
}

const isCascading = (fk: ForeignKey) => [fk.onDelete, fk.onUpdate].some((a) => a === "CASCADE" || a === "SET NULL" || a === "SET DEFAULT");

/**
 * O SQL Server recusa ciclos e mais de um caminho de cascata até a mesma tabela (erro 1785).
 * Devolve as FKs que precisam ir como NO ACTION.
 */
export function cascadeConflicts(m: LogicalModel): Set<string> {
  const conflicts = new Set<string>();
  const accepted: ForeignKey[] = [];
  const countPaths = (from: string, to: string): number =>
    from === to ? 1 : accepted.filter((f) => f.refTableId === from).reduce((n, f) => n + countPaths(f.tableId, to), 0);
  for (const fk of m.foreignKeys.filter(isCascading)) {
    const cyclic = fk.tableId === fk.refTableId || countPaths(fk.tableId, fk.refTableId) > 0;
    if (cyclic) { conflicts.add(fk.id); continue; }
    accepted.push(fk);
    if (m.tables.some((a) => m.tables.some((b) => a !== b && countPaths(a.id, b.id) > 1))) {
      accepted.pop();
      conflicts.add(fk.id);
    }
  }
  return conflicts;
}

/** Tabelas referenciadas primeiro (ciclos ficam na ordem original). */
export function sortTables(m: LogicalModel): Table[] {
  const out: Table[] = [];
  const state = new Set<string>();
  const visit = (t: Table) => {
    if (state.has(t.id)) return;
    state.add(t.id);
    for (const fk of m.foreignKeys) if (fk.tableId === t.id) { const r = tableById(m, fk.refTableId); if (r) visit(r); }
    out.push(t);
  };
  m.tables.forEach(visit);
  return out;
}

export function generateDDL(m: LogicalModel, o: PhysicalOptions, title = "modelo"): string {
  const d = o.dialect;
  const oneLine = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();
  const text = (s: string) => `'${(d === "mysql" ? s.replace(/\\/g, "\\\\") : s).replace(/'/g, "''")}'`;

  const q = (name: string): string => {
    if (!o.quoteAll && /^[A-Za-z][A-Za-z0-9_]*$/.test(name) && !RESERVED.has(name.toUpperCase())) return name;
    if (d === "mysql") return `\`${name.replace(/`/g, "``")}\``;
    if (d === "sqlserver") return `[${name.replace(/]/g, "]]")}]`;
    return `"${name.replace(/"/g, '""')}"`;
  };
  const schema = d === "sqlite" ? "" : o.schema.trim();
  const tn = (t: Table) => (schema ? `${q(schema)}.` : "") + q(o.prefix + t.name);

  const used = new Set<string>();
  /** Nome de constraint único e dentro do limite do SGBD. */
  const cname = (name: string) => {
    const max = LIMIT[d];
    let n = name.slice(0, max);
    for (let i = 2; used.has(n.toLowerCase()); i++) n = `${name.slice(0, max - String(i).length - 1)}_${i}`;
    used.add(n.toLowerCase());
    return q(n);
  };
  const cols = (t: Table, ids: string[]) => ids.map((id) => q(t.fields.find((f) => f.id === id)?.name ?? "?")).join(", ");

  const tables = sortTables(m).filter((t) => t.fields.length);
  const complete = (fk: ForeignKey) => fk.fieldIds.length > 0 && fk.fieldIds.length === fk.refFieldIds.length;
  const fks = m.foreignKeys.filter((fk) => complete(fk) && tables.some((t) => t.id === fk.tableId) && tables.some((t) => t.id === fk.refTableId));
  const conflicts = d === "sqlserver" ? cascadeConflicts(m) : new Set<string>();
  const position = new Map(tables.map((t, i) => [t.id, i]));
  // O SQLite não tem ALTER TABLE ... ADD CONSTRAINT, mas aceita referência a tabela futura.
  const inline = (fk: ForeignKey) => d === "sqlite" || (o.fkInline && position.get(fk.refTableId)! <= position.get(fk.tableId)!);

  const fkClause = (fk: ForeignKey, table: Table): { sql: string; note: string } => {
    const ref = tableById(m, fk.refTableId)!;
    let note = "";
    const actions = (["DELETE", "UPDATE"] as const).map((ev) => {
      const wanted = ev === "DELETE" ? fk.onDelete : fk.onUpdate;
      let a = mapAction(wanted, ev, d);
      if (a === null) { note = `${wanted} em ON ${ev} não é suportado neste SGBD e foi omitido`; a = ""; }
      if (a && a !== "NO ACTION" && conflicts.has(fk.id)) { note = `ON ${ev} ${wanted} geraria ciclo ou múltiplos caminhos de cascata; trocado por NO ACTION`; a = "NO ACTION"; }
      return a ? ` ON ${ev} ${a}` : "";
    });
    const name = cname(fk.name.trim() || `fk_${o.prefix}${table.name}_${ref.name}`);
    return { note, sql: `CONSTRAINT ${name} FOREIGN KEY (${cols(table, fk.fieldIds)}) REFERENCES ${tn(ref)} (${cols(ref, fk.refFieldIds)})${actions.join("")}` };
  };

  const out: string[] = [];
  if (o.comments) out.push(`-- ${oneLine(title)}\n-- Modelo físico para ${DIALECTS.find((x) => x.id === d)!.label}`);
  if (d === "sqlite") out.push("PRAGMA foreign_keys = ON;");
  if (o.drop && tables.length) {
    const rev = tables.toReversed();
    if (d === "sqlserver") // DROP TABLE falha se ainda houver FK apontando para a tabela
      out.push(fks.length ? `DECLARE @sql NVARCHAR(MAX) = N'';\nSELECT @sql += N'ALTER TABLE ' + QUOTENAME(OBJECT_SCHEMA_NAME(parent_object_id)) + N'.' + QUOTENAME(OBJECT_NAME(parent_object_id)) + N' DROP CONSTRAINT ' + QUOTENAME(name) + N';'\nFROM sys.foreign_keys\nWHERE referenced_object_id IN (${tables.map((t) => `OBJECT_ID(N${text(tn(t))})`).join(", ")});\nEXEC sp_executesql @sql;` : "");
    const line = (t: Table) =>
      d === "oracle" ? `BEGIN EXECUTE IMMEDIATE ${text(`DROP TABLE ${tn(t)} CASCADE CONSTRAINTS`)}; EXCEPTION WHEN OTHERS THEN IF SQLCODE != -942 THEN RAISE; END IF; END;\n/`
      : d === "ansi" ? `DROP TABLE ${tn(t)} CASCADE;`
      : `DROP TABLE IF EXISTS ${tn(t)}${d === "postgresql" ? " CASCADE" : ""};`;
    const body = rev.map(line).join("\n");
    out.push(d === "mysql" ? `SET FOREIGN_KEY_CHECKS = 0;\n${body}\nSET FOREIGN_KEY_CHECKS = 1;` : body);
  }

  const after: string[] = [];
  for (const t of tables) {
    const pks = pkFields(t);
    const lines: { sql: string; note?: string }[] = [];
    let pkDone = false;
    for (const f of t.fields) {
      const parts = [q(f.name)];
      const type = mapType(f.type, d);
      const auto = f.autoIncrement && /^(INT|INTEGER|BIGINT|SMALLINT|TINYINT)$/i.test(f.type.trim());
      if (auto && d === "sqlite" && f.pk && pks.length === 1) {
        parts.push("INTEGER PRIMARY KEY AUTOINCREMENT");
        pkDone = true;
      } else {
        parts.push(type);
        if (auto && (d === "postgresql" || d === "oracle" || d === "ansi")) parts.push("GENERATED BY DEFAULT AS IDENTITY");
        if (auto && d === "sqlserver") parts.push("IDENTITY(1,1)");
        // O Oracle exige DEFAULT antes de NOT NULL; os demais aceitam essa ordem.
        if (f.default.trim() && !auto) parts.push(`DEFAULT ${mapDefault(f.default, f.type, d)}`);
        if (f.notNull || f.pk) parts.push("NOT NULL");
        if (auto && d === "mysql") parts.push("AUTO_INCREMENT");
      }
      if (f.unique && !(f.pk && pks.length === 1)) {
        // No SQL Server, UNIQUE admite um único NULL; o índice filtrado reproduz o padrão SQL.
        if (d === "sqlserver" && !f.notNull && !f.pk)
          after.push(`CREATE UNIQUE INDEX ${cname(`uq_${o.prefix}${t.name}_${f.name}`)} ON ${tn(t)} (${q(f.name)}) WHERE ${q(f.name)} IS NOT NULL;`);
        else parts.push("UNIQUE");
      }
      if (d === "mysql" && o.comments && f.notes.trim()) parts.push(`COMMENT ${text(oneLine(f.notes))}`);
      lines.push({ sql: parts.join(" ") });
    }
    if (pks.length && !pkDone) lines.push({ sql: `CONSTRAINT ${cname(`pk_${o.prefix}${t.name}`)} PRIMARY KEY (${cols(t, pks.map((f) => f.id))})` });
    for (const u of t.uniques)
      lines.push({ sql: `CONSTRAINT ${cname(u.name.trim() || `uq_${o.prefix}${t.name}`)} UNIQUE (${cols(t, u.fieldIds)})` });
    for (const fk of fks.filter((x) => x.tableId === t.id && inline(x))) lines.push(fkClause(fk, t));

    const body = lines.map((l, i) => `${l.note ? `    -- ${l.note}\n` : ""}    ${l.sql}${i < lines.length - 1 ? "," : ""}`).join("\n");
    const tail = d === "mysql" ? ` ENGINE=InnoDB${o.comments && t.notes.trim() ? ` COMMENT=${text(oneLine(t.notes))}` : ""}` : "";
    const head = o.comments && t.notes.trim() && (d === "sqlite" || d === "sqlserver" || d === "ansi") ? `-- ${oneLine(t.notes)}\n` : "";
    out.push(`${head}CREATE TABLE ${tn(t)} (\n${body}\n)${tail};`);

    if (o.comments && (d === "postgresql" || d === "oracle")) {
      if (t.notes.trim()) after.push(`COMMENT ON TABLE ${tn(t)} IS ${text(oneLine(t.notes))};`);
      for (const f of t.fields) if (f.notes.trim()) after.push(`COMMENT ON COLUMN ${tn(t)}.${q(f.name)} IS ${text(oneLine(f.notes))};`);
    }
  }

  for (const t of tables)
    for (const fk of fks.filter((x) => x.tableId === t.id && !inline(x))) {
      const { sql, note } = fkClause(fk, t);
      out.push(`${note ? `-- ${note}\n` : ""}ALTER TABLE ${tn(t)}\n    ADD ${sql};`);
    }
  if (after.length) out.push(after.join("\n"));
  return out.filter(Boolean).join("\n\n") + "\n";
}

