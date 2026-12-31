// Thay @supabase/supabase-js và fetch trong kiểm thử: ghi lại mọi thao tác và trả dữ liệu dựng sẵn.
export const db = { ops: [], handlers: {} };
export const reset = (handlers = {}) => { db.ops = []; db.handlers = handlers; };
export const ops = (table, action) => db.ops.filter((o) => o.table === table && o.action === action);

class Query {
  constructor(table) { this.op = { table, action: 'select', filters: {} }; }
  select() { return this; }
  insert(values) { return this.#act('insert', values); }
  update(values) { return this.#act('update', values); }
  upsert(values) { return this.#act('upsert', values); }
  delete() { return this.#act('delete'); }
  #act(action, values) { Object.assign(this.op, { action, values }); return this; }
  eq(k, v) { this.op.filters[k] = v; return this; }
  neq() { return this; }
  is(k, v) { this.op.filters[k] = v; return this; }
  order() { return this; }
  limit() { return this; }
  maybeSingle() { return this; }
  single() { return this; }
  // Giống thư viện thật: yêu cầu chỉ được gửi khi await/then.
  then(resolve, reject) {
    db.ops.push(this.op);
    const handler = db.handlers[`${this.op.table}.${this.op.action}`];
    return Promise.resolve({ data: null, error: null, ...handler?.(this.op) }).then(resolve, reject);
  }
}

export const createClient = () => ({
  from: (table) => new Query(table),
  rpc: async (name, args) => {
    db.ops.push({ table: name, action: 'rpc', args });
    return { data: null, error: null, ...db.handlers[`rpc.${name}`]?.(args) };
  },
  auth: { getUser: async () => db.handlers.user?.() ?? { data: { user: null }, error: { message: 'no' } } },
});
