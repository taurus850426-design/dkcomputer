BEGIN;

-- Inventory quantity edits create ADJUSTMENT_IN ledgers. Create their funding lot
-- when the ledger cost is written, in the same transaction as the stock adjustment.
CREATE OR REPLACE FUNCTION public.dk_fund_inventory_quantity_increase()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  INSERT INTO public.inventory_funding_lots (
    id, item_id, source_ledger_id, source_key, owner,
    qty_received, qty_remaining, unit_cost, business_date, created_by
  )
  SELECT 'FL-ADJ-' || l.id, l.item_id, l.id, 'ledger:' || l.id, 'hala',
    l.qty, l.qty, COALESCE(NEW.unit_cost,0),
    COALESCE(l.business_date,public.dk_taiwan_today()), l.created_by
  FROM public.inventory_ledger l
  WHERE l.id=NEW.ledger_id AND l.movement_type='ADJUSTMENT_IN' AND l.qty>0
  ON CONFLICT (source_ledger_id) DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.dk_fund_inventory_quantity_increase() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS dk_fund_inventory_quantity_increase ON public.inventory_ledger_costs;
CREATE TRIGGER dk_fund_inventory_quantity_increase
  AFTER INSERT ON public.inventory_ledger_costs
  FOR EACH ROW EXECUTE FUNCTION public.dk_fund_inventory_quantity_increase();

COMMIT;
