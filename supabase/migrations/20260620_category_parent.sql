alter table categories
  add column if not exists parent_id uuid references categories(id) on delete set null;
