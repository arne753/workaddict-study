import type { HelpContent } from './types'

const en: HelpContent = {
  tracking: {
    summary:
      'Start a timer while you study, or add study time afterwards. Choose a subject if you like.',
    sections: [
      {
        heading: 'Timer',
        blocks: [
          'Type what you are working on, choose a project if you like, and click Start. The timer keeps running when you close the page and shows on every device you are signed in on.',
          'Click Stop to save the time as an entry. While a timer runs, the header shows the elapsed time and a stop button on every page.',
        ],
      },
      {
        heading: 'Manual entries',
        blocks: [
          'Switch the timer bar to “Manual” to add a time afterwards: date, start and end, or start and duration. An entry may run past midnight.',
          { note: 'Team leaders can also add an entry for another member.' },
        ],
      },
      {
        heading: 'Changing entries',
        blocks: [
          'Click the description, project or times of an entry in the list to change them right there. Press Enter to save or Esc to discard.',
          'Use “Me” and “Everyone” above the list to switch between your entries and the whole team’s.',
        ],
      },
      {
        heading: 'Stop timer when I close the page',
        blocks: [
          'In Settings you can choose whether the app asks to stop the timer at the moment you left when you open it again. Until then, other devices still show the timer as running.',
        ],
      },
    ],
    related: ['work-groups', 'calendar', 'time-zone'],
    keywords: ['timer', 'start', 'stop', 'manual', 'entry', 'edit', 'duration', 'overnight'],
  },
  token: {
    summary:
      'Your data lives in a private GitHub repository. You sign in with GitHub, and the app reads and writes the repository straight from your browser.',
    sections: [
      {
        heading: 'The data repository',
        blocks: [
          'All entries, projects and running timers are JSON files in a private repository that you control, for example my-team/time-data.',
          'Every change is a commit with a readable message, so the repository is also a history you can look at and revert.',
          'In Workaddict Study, members write only their own entry and timer files unless they are Leaders. Collaborators with GitHub Write access can still edit the files on GitHub.',
        ],
      },
      {
        heading: 'Signing in with GitHub',
        blocks: [
          'If “Sign in with GitHub” is available, authorize this deployment’s GitHub App and choose the private data repository. You don’t create or share a token. If the button is missing, ask your deployment owner to configure it.',
          'The app only reaches repositories where an owner installed the Workaddict app and you have access. If your repository is missing from the list, an owner has to install the app for it; the app gives you a ready-made message.',
          {
            note: 'The hosted Study deployment has no scheduled GitHub sign-in expiry. Choose “Stay signed in on this device” on a trusted device to keep the workspace after closing the tab. If GitHub revokes the authorization, sign in again with the same account. To revoke access everywhere, go to GitHub → Settings → Applications → Authorized GitHub Apps.',
          },
        ],
      },
      {
        heading: 'A token instead (advanced)',
        blocks: [
          'You can still sign in with a personal access token: “Sign in with a token instead”. A token is like a password for one purpose. You create it on GitHub, and the app sends it only to api.github.com.',
          'Use a fine-grained token limited to the data repository with the permission “Contents: Read and write”. Then the token can’t touch anything else.',
          {
            note: 'Treat the token like a password: don’t share it and don’t paste it on shared computers.',
          },
        ],
      },
      {
        heading: 'Setting up for the first time',
        blocks: [
          'If your team doesn’t have a data repository yet, the setup wizard walks you through setting up a private repository and inviting members. Install your deployment’s GitHub App only for the repositories it needs.',
          { link: '/setup', label: 'Start the setup' },
        ],
      },
    ],
    related: ['workspaces', 'roles'],
    keywords: [
      'github',
      'sign in with github',
      'github app',
      'install',
      'pat',
      'personal access token',
      'repository',
      'sign in',
      'login',
      'fine-grained',
      'classic',
      'setup',
      'repo',
    ],
  },
  workspaces: {
    summary:
      'A workspace is a data repository saved on this device with your sign-in. Several workspaces let you switch between teams with one click.',
    sections: [
      {
        heading: 'Saving a workspace',
        blocks: [
          'Sign in on the sign-in page (“Sign in” at the top of the start page). With “Stay signed in on this device”, your sign-in is saved encrypted in this browser and the app opens your workspace next time without asking.',
          'Without it, you are signed in for this tab only and sign in again next time.',
          {
            note: 'Anyone who uses the same browser profile can open your saved workspaces. On a shared computer, uncheck “Stay signed in” or set a password.',
          },
        ],
      },
      {
        heading: 'Optional password',
        blocks: [
          'Settings → Saved sign-ins and recovery → “Lock with a password” makes the app ask for a password on every visit. It is meant for computers that other people use too.',
          {
            note: 'The password cannot be recovered. If you forget it, reset the workspaces on this device and sign in again. Nothing on GitHub changes.',
          },
          'You can change or remove the password in the same place. “Lock” in the avatar menu (only with a password) closes the workspaces in all open tabs.',
        ],
      },
      {
        heading: 'Switching and adding',
        blocks: [
          'The name of the open workspace is shown in the top bar. Click it to switch, or choose “+ Add workspace”.',
          'Each tab has its own open workspace, so two tabs can show two teams.',
        ],
      },
      {
        heading: 'Moving to another device',
        blocks: [
          'Settings → Saved sign-ins and recovery → “Export workspaces” asks for a file password and downloads an encrypted file. Import it on the other device with that file password.',
        ],
      },
    ],
    related: ['token'],
    keywords: [
      'profile',
      'vault',
      'password',
      'unlock',
      'lock',
      'switch',
      'export workspaces',
      'import workspaces',
      'forgot',
    ],
  },
  roles: {
    summary: 'People shows every member, their study groups, and their role.',
    sections: [
      {
        heading: 'Workers and Team Leaders',
        blocks: [
          'Workers track and edit their own time, choose their assigned subjects, and view team activity, calendars and statistics.',
          'Team Leaders also manage projects, study groups, imports and history, and can edit other members’ entries or stop their timers.',
        ],
      },
      {
        heading: 'Who can change roles?',
        blocks: [
          'Only authorized GitHub repository admins change roles in People. They are always Team Leaders. A Team Leader without GitHub admin rights cannot promote anyone.',
          {
            note: 'GitHub Write collaborators can bypass these application rules by editing repository files directly. Give repository access only to people you trust.',
          },
        ],
      },
    ],
    related: ['work-groups', 'team-now'],
    keywords: ['permission', 'admin', 'worker', 'leader', 'people', 'berechtigung', 'mitglieder'],
  },
  'work-groups': {
    summary:
      'A project is a subject. Use Projects to assign subjects and People to organize study groups.',
    sections: [
      {
        heading: 'Create or assign subjects',
        blocks: [
          'Create a subject with a name and a color. Choose Everyone in the workspace or select one or more study groups before saving.',
          'Team Leaders can filter by project name, study direction, group, status or access. Select the matching subjects and choose Assign groups. Make exclusive to selected groups clears shared and individual access; add, remove and replace groups only affect group assignments. Detect study groups from names skips unknown or conflicting codes.',
          'Add projects in bulk accepts one name per line and lets you correct access, names and colors in the preview. Archive hides subjects from the picker but keeps past time and favorites. Permanent deletion is preview-only in GitHub workspaces.',
        ],
      },
      {
        heading: 'Manage group membership',
        blocks: [
          'Use Edit groups by a name on People to add or remove that person. Select several names and click Add to group to add them together. Past entries and team activity stay visible.',
        ],
      },
    ],
    related: ['roles', 'calendar'],
    keywords: [
      'project',
      'subject',
      'group',
      'color',
      'archive',
      'assign',
      'projekt',
      'fach',
      'gruppe',
    ],
  },
  'team-now': {
    summary:
      'Dashboard shows what the whole team is studying and how much time everyone tracked today.',
    sections: [
      {
        heading: 'Read the table',
        blocks: [
          'Running timers appear first. Others are ordered by most recent activity. Today’s bars compare study time against the busiest member, including active time.',
          {
            link: '/dashboard',
            label: 'Open Dashboard',
          },
        ],
      },
      {
        heading: 'Edit a live description',
        blocks: [
          'Use Edit description by your timer on the Dashboard, or save the description in Tracker. The timer keeps running and other members see the edit after automatic sync.',
          'Team Leaders can stop others’ timers. Use Calendar or Statistics for previous days.',
        ],
      },
    ],
    related: ['tracking', 'calendar', 'roles'],
    keywords: ['live', 'running', 'team today', 'dashboard', 'übersicht'],
  },
  calendar: {
    summary:
      'Calendar starts on the current Monday–Sunday week and shows your own sessions on an hourly grid.',
    sections: [
      {
        heading: 'Find a study session',
        blocks: [
          'Use the arrows, Today, or the date picker to move to another period. Choose Day, Week or Month. The + and − controls change the hour height.',
          'Select another member, or All members, to inspect their activity. Click a block to see details; Workers can only edit their own completed entries.',
        ],
      },
      {
        heading: 'Read totals and overlaps',
        blocks: [
          'Colored blocks show project and duration. Overlaps sit side by side. Overnight sessions split at local midnight and each heading shows that day’s tracked time.',
          {
            note: 'The grid uses the displayed time zone. Clock changes leave skipped hours empty and place repeated times side by side. Totals always use elapsed time.',
          },
        ],
      },
    ],
    related: ['time-zone', 'roles', 'team-now'],
    keywords: ['calendar', 'week', 'day', 'month', 'overlap', 'kalender', 'woche', 'zoom'],
  },
  export: {
    summary: 'Download statistics as a report or spreadsheet, or all data as a backup.',
    sections: [
      {
        heading: 'Reports and spreadsheets',
        blocks: [
          'On the Statistics page, set the period and filters, then open “Export”:',
          {
            list: [
              'PDF report with totals, charts and the entry list',
              'Excel (.xlsx) and OpenDocument (.ods) with sheets for summary, entries, projects and members',
              'CSV with one row per entry',
            ],
          },
          'Exports contain only what the current filters show.',
        ],
      },
      {
        heading: 'Backup',
        blocks: [
          'Settings → Advanced / Data Management → “Download backup” saves all entries and workspace data as one JSON file.',
          'Your data is also safe in the data repository and its commit history.',
        ],
      },
    ],
    related: ['calendar', 'clockify-import'],
    keywords: ['pdf', 'excel', 'xlsx', 'ods', 'csv', 'download', 'report', 'backup', 'json'],
  },
  'clockify-import': {
    summary:
      'Team leaders can move projects and time entries from Clockify to Workaddict in one go.',
    sections: [
      {
        heading: 'Before you start',
        blocks: [
          'You need a Clockify API key: account menu (top right) → Preferences → Advanced → Manage API keys → Generate. The key is sent only to Clockify and is not saved.',
          {
            note: 'The import replaces existing entries and workspace data in the data repository. The app warns you and shows how much will be replaced.',
          },
        ],
      },
      {
        heading: 'The steps',
        blocks: [
          {
            steps: [
              'Settings → Advanced / Data Management → start the Clockify import.',
              'Choose the Clockify workspace.',
              'Map each Clockify user to a GitHub login, keep them as a former member, or skip them.',
              'Check the preview and confirm. Everything is written in one commit.',
            ],
          },
          'Clients, tasks, billable flags and rates are not imported.',
          { link: 'seo:import-from-clockify', label: 'Detailed guide: moving from Clockify' },
        ],
      },
      {
        heading: 'Afterwards',
        blocks: [
          'Mapped someone wrongly? Settings → Advanced / Data Management → “Reassign entries” moves all entries of one member to another.',
        ],
      },
    ],
    related: ['export', 'roles'],
    keywords: ['clockify', 'import', 'migrate', 'switch', 'api key', 'move'],
  },
  'time-zone': {
    summary:
      'Times and days are shown in one effective time zone, so the whole team sees the same days.',
    sections: [
      {
        heading: 'Which zone is used',
        blocks: [
          {
            steps: [
              'Your device override, if you chose one in Settings',
              'Otherwise the team time zone, set by a team leader',
              'Otherwise the zone your browser reports',
            ],
          },
          'Settings shows the effective zone and where it comes from.',
        ],
      },
      {
        heading: 'Browser reports UTC?',
        blocks: [
          'Some browsers hide the real time zone and report UTC. Then times look shifted. Ask your team leader to set the team time zone.',
          'If times were saved in the wrong zone, team leaders can shift them under Settings → Advanced / Data Management → “Shift entry times”.',
        ],
      },
    ],
    related: ['tracking'],
    keywords: ['zone', 'utc', 'timezone', 'shift', 'hours wrong', 'clock'],
  },
}

export default en
