#!/usr/bin/env node
const { fixture } = require("../dist/fixture.js");
const { simulate, summarize } = require("../dist/engine.js");

const result = simulate(fixture);
process.stdout.write(`${JSON.stringify(summarize(fixture, result), null, 2)}\n`);
