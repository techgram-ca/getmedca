-- The reminder template migration did its job: the settings row carries a
-- subject and a body, and the body still has the placeholders the renderer
-- fills. A seeded template that came out blank would chase every pharmacy
-- with an empty email, and nothing upstream of this would notice.
begin;

-- The settings row comes from seed.sql, which the harness does not run, so
-- it is made here as production already has it. That a bare insert comes
-- back carrying the chaser is the thing worth checking: the text is a
-- column default, so it reaches a row made before this migration and a row
-- made after it alike.
insert into public.platform_settings (id) values (1) on conflict (id) do nothing;

do $$
declare
  s text;
  b text;
begin
  select invoice_reminder_subject, invoice_reminder_body
    into s, b
    from public.platform_settings
   where id = 1;

  if s is null or btrim(s) = '' then
    raise exception 'the reminder subject was not seeded';
  end if;
  if b is null or btrim(b) = '' then
    raise exception 'the reminder body was not seeded';
  end if;

  -- Each placeholder the TypeScript renderer knows how to fill, spelled the
  -- way it spells them. A typo here is a [pharmacy-nmae] reaching a pharmacy.
  foreach s in array array['[pharmacy-name]', '[amount-due]', '[total-deliveries]', '[bill-month]', '[bill-year]', '[invoice-link]']
  loop
    if position(s in b) = 0 then
      raise exception 'the seeded body is missing %', s;
    end if;
  end loop;

  -- The body is written with real newlines, not the two characters \n. A
  -- chaser that arrives as one long line is the thing chr(10) is here for.
  if position(chr(10) in b) = 0 then
    raise exception 'the seeded body has no line breaks';
  end if;
end $$;

-- Editing it is an ordinary update: nothing constrains it to the seeded text.
update public.platform_settings
   set invoice_reminder_subject = 'Overdue: [bill-month]',
       invoice_reminder_body = 'Hello [pharmacy-name], you owe [amount-due].'
 where id = 1;

do $$
begin
  if (select invoice_reminder_subject from public.platform_settings where id = 1) <> 'Overdue: [bill-month]' then
    raise exception 'an admin edit did not stick';
  end if;
end $$;

rollback;
