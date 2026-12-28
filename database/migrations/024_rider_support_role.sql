SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

ALTER TYPE platform_role ADD VALUE 'rider_support';
