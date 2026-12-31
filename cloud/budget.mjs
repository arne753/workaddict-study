// Conservative scenario estimates. These are not provider usage counters.
// Marginal daily traffic on a one-year dataset with two sessions/member/day.
// No GitHub data, billing access, account baselines or secrets required.
for (const active of [false, true]) {
  const hours = active ? 6 : 2
  const sessions = active ? 6 : 2
  const messages = active ? 8 : 2
  const edits = active ? 4 : 2
  const thread = active ? 40 : 10
  for (const n of [10, 15, 30, 50]) {
    const listeners = Math.ceil(n * (active ? 0.3 : 0.2))
    const actions = sessions * 3 + edits // start, update, stop plus settings
    const recipients = actions * listeners
    const leases = 1 + Math.ceil((hours * 60) / 29)
    const sync = hours * 30 + recipients + actions
    const pages = Math.ceil((730 * n) / 1100)
    const history = sessions * listeners
    const inbox = hours * 30 + thread + messages * 3
    // Additional 12 requests for focus/reconnect, metadata and trophies.
    const perUser = 12 + leases * 2 + sync + actions + pages + history + inbox + messages * 2
    const preflights = hours * 6 * 4 + messages * 2 + leases
    const requests = n * (perUser + preflights) + 4
    // A cold browser gets up to four months from D1 and older months
    // from the object. Allow a full uncached pass shared across the group.
    const reads = Math.ceil(
      n *
        (310 * n +
          pages * 5 +
          sync * 7 +
          history * 72 +
          inbox * (n + 16) +
          (leases + actions + messages * 2 + edits * listeners) * (n + 30) +
          sessions * 65 +
          12 * hours * n +
          250 +
          (active ? 150 * n : 0)) +
        n * 730,
    )
    // Includes indexes, receipt/lease expiry, message cleanup and bursts of
    // award publication. Read-only inbox calls are edge rate limited.
    const writes = n * (leases * 6 + sessions * 50 + edits * 22 + messages * 22 + (active ? 40 : 0))
    const doRequests = n * perUser
    const doRows = 30 * n * n // two index/table visits per older shard plus slack
    const doWrites = 30 * n // even a full cache rebuild
    // Hibernating sockets, one object. Model one extra second active per
    // request, capped at 24h. A continuously awake 128 MiB object uses 10,800.
    const gbSeconds = Math.ceil(Math.min(86400, doRequests * 1.2) / 8)
    const headroom = Math.floor(
      100 *
        (1 -
          Math.max(
            requests / 100000,
            reads / 5000000,
            writes / 100000,
            doRequests / 100000,
            doRows / 5000000,
            doWrites / 100000,
            gbSeconds / 13000,
          )),
    )
    console.log(
      [
        n,
        active ? 'busy' : 'regular',
        requests,
        reads,
        writes,
        doRequests,
        doRows,
        doWrites,
        gbSeconds,
        headroom,
      ].join(' | '),
    )
  }
}

// All members simultaneously connected on two devices for 12 hours.
// One extra settings update per person, eight sends, 20 thread requests
// per device and a retry of every stop. Count public HTTP preflights and
// conservatively count one helper invocation for every lease renewal.
for (const n of [10, 15, 30, 50]) {
  const devices = 2 * n
  const leases = 25,
    checks = 72,
    messages = 8,
    threads = 20
  for (const sessions of [10, 15, 20]) {
    const pages = Math.ceil((n * 13) / 40) * 3
    const sync = checks + leases + n + 20
    const inbox = checks + leases + threads + 3 * messages
    const commands = n * (sessions * 4 + 1 + 2 * messages)
    const preflight = checks * 2 + leases + 1 + 2 * sessions + threads + 2 * messages
    const requests = devices * (leases * 2 + pages + sync + inbox) + commands
    const worker = requests + devices * (preflight + leases) + 4
    // Allow four uncached history passes shared by the workspace.
    // Budget three row visits per connected socket for lease validation.
    const reads =
      n * 730 * 4 +
      devices * (sync * (n + 7) + inbox * (n + 16) + pages * 6 + leases * 6 + 500) +
      n * sessions * (3 * (3 * devices + n + 26) + 100) +
      n * (1 + 2 * messages) * (n + 30) +
      n * 200
    const writes = n * (sessions * 50 + 2 * leases * 6 + messages * 22 + 62)
    const objectReads = devices * n * 30,
      objectWrites = 30 * n
    const duration = (12 * 3600) / 8
    const limits = [100000, 5000000, 100000, 100000, 5000000, 100000, 13000]
    const totals = [worker, reads, writes, requests, objectReads, objectWrites, duration]
    const reserve = [9202, 177998, 3884, 18, 13, 10, 4]
    const unused = Math.floor(
      100 * (1 - Math.max(...totals.map((v, i) => (v + reserve[i]) / limits[i]))),
    )
    console.log([n, 'exam ' + sessions, ...totals, unused].join(' | '))
  }
}
