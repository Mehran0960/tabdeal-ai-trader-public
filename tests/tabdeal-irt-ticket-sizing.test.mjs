import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateTabdealIrtPaperTicket,
  TABDEAL_IRT_MIN_SIDE_DEPTH_MULTIPLE
} from "../workers/tabdeal-mvp-shadow/index.js";

test("expands the IRT Paper ticket when the exchange minimum base quantity exceeds the reference ticket",()=>{
  const ticket=calculateTabdealIrtPaperTicket({
    price:18_100_000_000,
    referenceNotionalIrt:1_500_000,
    minQty:"0.0001",
    stepSize:"0.000001",
    minNotional:"50000"
  });
  assert.equal(ticket.usable,true);
  assert.equal(ticket.quantity,0.0001);
  assert.equal(ticket.notionalIrt,1_810_000);
  assert.equal(ticket.expandedForExchangeMinimum,true);
  assert.ok(ticket.notionalIrt>=ticket.minimumQuantity*18_100_000_000);
  assert.ok(ticket.notionalIrt>=ticket.minimumNotionalIrt);
});

test("keeps the reference IRT Paper ticket when it already clears all exchange minimums",()=>{
  const ticket=calculateTabdealIrtPaperTicket({
    price:500_000_000,
    referenceNotionalIrt:1_500_000,
    minQty:"0.001",
    stepSize:"0.001",
    minNotional:"50000"
  });
  assert.equal(ticket.usable,true);
  assert.equal(ticket.quantity,0.003);
  assert.equal(ticket.notionalIrt,1_500_000);
  assert.equal(ticket.expandedForExchangeMinimum,false);
});

test("IRT required two-sided depth remains at least five times the actual virtual ticket",()=>{
  assert.equal(TABDEAL_IRT_MIN_SIDE_DEPTH_MULTIPLE,5);
  const actualTicketIrt=1_810_000;
  const bridgeMidIrt=300_000;
  const existingFloorIrt=25*bridgeMidIrt;
  const requiredDepthIrt=Math.max(existingFloorIrt,actualTicketIrt*TABDEAL_IRT_MIN_SIDE_DEPTH_MULTIPLE);
  assert.equal(requiredDepthIrt,9_050_000);
  assert.ok(requiredDepthIrt/bridgeMidIrt>=25);
  assert.ok(requiredDepthIrt/actualTicketIrt>=5);
});

test("invalid or incomplete IRT exchange rules fail closed",()=>{
  for(const input of [
    {},
    {price:100,referenceNotionalIrt:1000,minQty:0,stepSize:0.01,minNotional:10},
    {price:100,referenceNotionalIrt:1000,minQty:0.01,stepSize:0,minNotional:10},
    {price:100,referenceNotionalIrt:1000,minQty:0.01,stepSize:0.01,minNotional:0}
  ]) {
    assert.equal(calculateTabdealIrtPaperTicket(input).usable,false);
  }
});
