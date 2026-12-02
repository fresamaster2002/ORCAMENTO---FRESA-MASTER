create table public.inventory_settings (
  owner_id uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  deposit_id text not null check (deposit_id ~ '^[1-9][0-9]*$')
);

create table public.inventory_operations (
  owner_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  id text not null,
  record jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (owner_id, id)
);

create index inventory_operations_history on public.inventory_operations (owner_id, updated_at desc);
alter table public.inventory_settings enable row level security;
alter table public.inventory_operations enable row level security;
revoke all on public.inventory_settings, public.inventory_operations from anon;
grant select, insert, update on public.inventory_settings, public.inventory_operations to authenticated;

create policy "owner inventory settings" on public.inventory_settings for all to authenticated
  using (owner_id = (select auth.uid()) and lower(coalesce((select auth.jwt() ->> 'email'), '')) = 'fresamaster0@gmail.com')
  with check (owner_id = (select auth.uid()) and lower(coalesce((select auth.jwt() ->> 'email'), '')) = 'fresamaster0@gmail.com');
create policy "owner inventory operations" on public.inventory_operations for all to authenticated
  using (owner_id = (select auth.uid()) and lower(coalesce((select auth.jwt() ->> 'email'), '')) = 'fresamaster0@gmail.com')
  with check (owner_id = (select auth.uid()) and lower(coalesce((select auth.jwt() ->> 'email'), '')) = 'fresamaster0@gmail.com');
