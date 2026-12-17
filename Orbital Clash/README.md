# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## Player names (Supabase)

The first time a browser opens the game it asks for a name, which is saved to the `players` table in Supabase (one row per browser). Set up the table once in the Supabase SQL editor:

```sql
create table players (
  id uuid primary key,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table players enable row level security;

create policy "anon can read players" on players for select to anon using (true);
create policy "anon can add players" on players for insert to anon with check (true);
create policy "anon can rename players" on players for update to anon using (true) with check (true);
```

Visit counting and the PLAYERS list need these extra columns and function (run once in the SQL editor, safe to re-run):

```sql
alter table players add column if not exists plays integer not null default 0;
alter table players add column if not exists last_active_at timestamptz not null default now();

create or replace function record_visit(player_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update players
  set plays = plays + 1, last_active_at = now()
  where id = player_id;
$$;

grant execute on function record_visit(uuid) to anon;
```

Put the project URL and publishable key in `Orbital Clash/.env.local` (git-ignored):

```
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable-key>
```

For a deployed build, add the same two variables to the hosting provider's environment settings.

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.
