import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();

// Join tickets last a minute. This clears the ones nobody came back to use.
crons.interval('sweep unused tickets', { hours: 6 }, internal.tickets.sweep);

export default crons;
