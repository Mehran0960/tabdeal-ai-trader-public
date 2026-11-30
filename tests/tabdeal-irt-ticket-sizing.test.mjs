import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateTabdealIrtPaperTicket,
  TABDEAL_IRT_LOCAL_PAPER_NOTIONAL_IRT,
  TABDEAL_IRT_PAPER_MAX_NOTIONAL_IRT,
  TABDEAL_IRT_PAPER_MAX_NOTIONAL_MULTIPLE,
  TABDEAL_IRT_MIN_SIDE_DEPTH_MULTIPLE
} from "../workers/tabdeal-mvp-shadow/index.js";

test("IRT Paper target is 75,000 Toman with a 25% maximum size tolerance",()=>{
  assert.equal(TABDEAL_IRT_LOCAL_PAPER_NOTIONAL_IRT,75_000);
  assert.equal(TABDEAL_IRT_PAPER_MAX_NOTIONAL_MULTIPLE,1.25);
  assert.equal(TABDEAL_IRT_PAPER_MAX_NOTIONAL_IRT,93_750);
});

test("BTCIRT lot rounding stays close to the 75,000-Toman target",()=>{
  const ticket=calculateTabdealIrtPaperTicket({
    price:18_000_000_000,
    minQty:"0.00000100",
    stepSize:"0.00000001",
    minNotional:"50000"
  });
  assert.equal(ticket.usable,true);
  assert.equal(ticket.referenceNotionalIrt,75_000);
  assert.equal(ticket.quantity,0.00000417);
  assert.equal(ticket.notionalIrt,75_060);
  assert.ok(ticket.notionalIrt<=93_750);
  assert.equal(ticket.expandedForExchangeMinimum,false);
});

test("ETHIRT lot rounding stays close to the 75,000-Toman target",()=>{
  const ticket=calculateTabdealIrtPaperTicket({
    price:500_000_000,
    minQty:"0.00001000",
    stepSize:"0.00000100",
    minNotional:"50000"
  });
  assert.equal(ticket.usable,true);
  assert.equal(ticket.quantity,0.00015);
  assert.equal(ticket.notionalIrt,75_000);
  assert.equal(ticket.expandedForExchangeMinimum,false);
});

test("rejects symbols whose exchange minimum would force an oversized IRT ticket",()=>{
  const ticket=calculateTabdealIrtPaperTicket({
    price:18_100_000_000,
    minQty:"0.0001",
    stepSize:"0.000001",
    minNotional:"50000"
  });
  assert.equal(ticket.usable,false);
  assert.equal(ticket.reason,"irt_paper_ticket_exceeds_target_size_tolerance");
  assert.ok(ticket.requiredNotionalIrt>ticket.maxNotionalIrt);
});

test("IRT two-sided depth remains at least five times the actual virtual ticket",()=>{
  assert.equal(TABDEAL_IRT_MIN_SIDE_DEPTH_MULTIPLE,5);
  const actualTicketIrt=75_060;
  const bridgeMidIrt=300_000;
  const existingFloorIrt=25*bridgeMidIrt;
  const requiredDepthIrt=Math.max(existingFloorIrt,actualTicketIrt*TABDEAL_IRT_MIN_SIDE_DEPTH_MULTIPLE);
  assert.equal(requiredDepthIrt,7_500_000);
  assert.ok(requiredDepthIrt/bridgeMidIrt>=25);
  assert.ok(requiredDepthIrt/actualTicketIrt>=5);
});

test("invalid or incomplete IRT exchange rules fail closed",()=>{
  for(const input of [
    {},
    {price:100,referenceNotionalIrt:1000,minQty:0,stepSize:0.01,minNotional:10},
    {price:100,referenceNotionalIrt:1000,minQty:0.01,stepSize:0,minNotional:10},
    {price:100,referenceNotionalIrt:1000,minQty:0.01,stepSize:0.01,minNotional:0},
    {price:100,referenceNotionalIrt:1000,maxNotionalIrt:999,minQty:0.01,stepSize:0.01,minNotional:10}
  ]) {
    assert.equal(calculateTabdealIrtPaperTicket(input).usable,false);
  }
});
