create table public.inventory_minimums (
  owner_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  product_id text not null check (product_id ~ '^[1-9][0-9]*$'),
  minimum numeric(13,3) not null check (minimum >= 0 and minimum <= 1000000000),
  primary key (owner_id, product_id)
);

alter table public.inventory_minimums enable row level security;
revoke all on public.inventory_minimums from anon;
grant select, insert, update, delete on public.inventory_minimums to authenticated;

create policy "owner inventory minimums" on public.inventory_minimums for all to authenticated
  using (owner_id = (select auth.uid()) and lower(coalesce((select auth.jwt() ->> 'email'), '')) = 'fresamaster0@gmail.com')
  with check (owner_id = (select auth.uid()) and lower(coalesce((select auth.jwt() ->> 'email'), '')) = 'fresamaster0@gmail.com');
