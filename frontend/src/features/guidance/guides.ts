import type { Guide } from "./Guide";

export const welcome: Guide = {
  title: "Getting started",
  intro: "Plan an event, then test how it would handle a disruption.",
  steps: [
    ["Open your workspace", "Sign in if you have an account. Otherwise, select Sign up to create one."],
    ["Create an event", "In My Events, choose New event. Enter the details yourself or start with a short description."],
    ["Build a schedule", "Add rooms and activities. Use AI Planner to preview a timetable, then review it before applying."],
  ],
};

export const accountGuides = {
  register: {
    title: "Create an account",
    intro: "Your account gives you a private workspace for your events.",
    steps: [
      ["Enter your details", "Use your full name and an email address you can remember for future sign-ins."],
      ["Choose a password", "Use at least 12 characters and enter the same password in both fields."],
      ["Open My Events", "Select Create account. Your new workspace starts empty. Choose New event to begin."],
    ],
  },
  login: {
    title: "Sign in",
    intro: "Use the email address and password you registered with.",
    steps: [
      ["Check your details", "Use the eye icon to check your password before you submit the form."],
      ["Return to your events", "Select Sign in and open an event from My Events."],
      ["First visit?", "Choose Create an account below the form to set up your workspace."],
    ],
  },
} satisfies Record<string, Guide>;

export const firstEvent: Guide = {
  title: "My Events",
  intro: "Start with your first event. You can build the schedule later.",
  steps: [
    ["Choose New event", "Start from a blank form or describe your event in Hebrew or English with Create with AI."],
    ["Save a draft", "Enter the event name, hours and time zone. Add rooms and activities now or return to them later."],
    ["Plan the day", "Open Schedule to place activities. Use Resources to add rooms, people and equipment."],
  ],
};

export const portfolio: Guide = {
  title: "My Events",
  intro: "Find an existing event or start planning a new one.",
  steps: [
    ["Find an event", "Search by name or venue. Select a status to narrow the list, or All to see every event."],
    ["Open a workspace", "Select Open event to see its overview. The gear opens event settings directly."],
    ["Start planning", "Choose New event to create a draft. You can add rooms and activities now or later."],
  ],
};

export const overview: Guide = {
  title: "Event overview",
  intro: "Use this dashboard to decide what needs your attention next.",
  steps: [
    ["Start with Needs attention", "Follow the suggested action to address missing assignments, scheduling issues or open incidents."],
    ["Explore the counts", "Select a card to open the related screen. During planning, Readiness checks opens the next incomplete item or Settings if all checks passed."],
    ["Review the latest change", "Open the latest entry to see who made the change and compare the values before and after."],
  ],
};

export const readOnly: Guide = {
  title: "Viewing an event",
  intro: "This view is read-only. You can still explore the event.",
  steps: [
    ["Review the plan", "Open Schedule to inspect activities, rooms and times. Use Resources to see availability."],
    ["Inspect a decision", "Open Incidents for the original report or History for the changes recorded after approval."],
  ],
};

export const viewerPortfolio: Guide = {
  title: "My Events",
  intro: "View events shared with you.",
  steps: [
    ["Find an event", "Search by name or venue, or choose a status. Select All to reset the status filter."],
    ["Open event", "Use Overview to check the event status, Schedule to see activities and History to review changes."],
  ],
};

export const creation = {
  details: {
    title: "Create Event · Event details",
    intro: "Give the event a name, start and end time, and time zone.",
    steps: [
    ["Enter the essentials", "Start with the event name. Add the venue and expected attendance if you know them."],
    ["Check the local time", "Set the event’s time zone and enter its operating hours using the venue’s local time."],
      ["Continue or save", "Continue takes you to Rooms. Save draft creates the event now and opens Schedule."],
    ],
  },
  brief: {
    title: "Create with AI · Event brief",
    intro: "Describe your event in Hebrew or English. Start with what you know.",
    steps: [
      ["Write a short brief", "Include the date, venue, rooms and activities if you know them. You can leave activity times open."],
      ["Generate event draft", "Review the fields AI fills in. Answer any follow-up questions or edit the fields yourself."],
      ["Check the essentials", "Confirm the event’s name, hours and time zone. Use Continue to review the suggested rooms."],
    ],
    example: "Plan a workshop in Tel Aviv on May 20, 2027, from 09:00 to 17:00. We have a 60-seat hall and a one-hour keynote for 50 people.",
  },
  clarify: {
    title: "Create with AI · Review your draft",
    intro: "Check the draft and fill in any missing details.",
    steps: [
      ["Review the draft", "Edit fields directly. If there are follow-up questions, enter your answers and select Update AI draft."],
      ["Verify the event", "Check the date, hours and time zone. If AI suggested a zone, confirm it only if it matches the venue."],
      ["Keep your progress", "Save progress saves the AI draft. Continue takes you to Rooms, where you can confirm the inventory."],
    ],
  },
  rooms: {
    title: "Create Event · Rooms",
    intro: "Add the rooms you can use and check their capacity.",
    steps: [
      ["Add a room", "Enter its name, number of seats and built-in features such as Wi-Fi or a fixed projector."],
      ["Set availability", "Add windows if the room is available for only part of the event. An empty list means all event hours."],
      ["Confirm the inventory", "Check each AI suggestion against the venue. Only confirmed rooms are included when you create the event."],
    ],
  },
  staff: {
    title: "Create Event · Staff & equipment",
    intro: "List available people and shared equipment.",
    steps: [
      ["Add staff", "Enter each person’s role and skills. Add shifts for anyone working limited hours."],
      ["Add equipment", "Enter the number of available units and any time restrictions. Keep built-in features on the room."],
      ["Check suggestions", "Confirm only the resources you actually have. You can add more in Resources after saving."],
    ],
  },
  activities: {
    title: "Create Event · Activities",
    intro: "Describe each session. You can assign its time and room later.",
    steps: [
      ["Add an activity", "Enter a title, duration in minutes and expected attendance. The planner uses these to find suitable slots."],
      ["Describe what it needs", "List room features separately from staff roles and equipment quantities."],
      ["Review the draft", "Continue to check your event. Use Back to correct an earlier step."],
    ],
  },
  review: {
    title: "Create Event · Review",
    intro: "Check what will be included before creating the event.",
    steps: [
      ["Review the details", "Check the hours, activities and scheduling requirements. Use Back to correct anything."],
      ["Confirm resources", "Only confirmed rooms, staff and equipment will be saved. Check each suggestion before confirming it."],
      ["Create draft", "Save the event and open Schedule. You can then place activities manually or use AI Planner."],
    ],
  },
} satisfies Record<string, Guide>;

export const schedule: Guide = {
  title: "Schedule",
  intro: "See when and where activities happen, then check the plan for conflicts.",
  steps: [
    ["Check the timetable", "Pick a day and filter by room or staff. Select an activity to inspect its assignments. Striped areas mark approved room outages."],
    ["Fill gaps", "Add activities with a duration and attendance. Use AI Planner to suggest times and rooms, or enter them yourself."],
    ["Validate the schedule", "Select Validate schedule to check the entire event. Open Schedule checks for details and links to affected activities."],
  ],
};

export const planner: Guide = {
  title: "AI Schedule Planner",
  intro: "Describe your rules or ask the planner to choose times and rooms.",
  steps: [
    ["Prepare the inputs", "Add activities with durations and at least one room. Check resource availability before generating a plan."],
    ["Write your instructions", "Use “must” for a rule and “prefer” for a flexible choice. Include any sessions that need to stay fixed."],
    ["Generate preview", "Check the proposed timetable and the differences. Choose Apply schedule only when you are ready to save the changes."],
  ],
  example: "Choose times and rooms automatically. Keep the opening talk before the workshops and leave a 15-minute break.",
};

export const preview: Guide = {
  title: "Review a schedule preview",
  intro: "Compare the proposed timetable with the current schedule.",
  steps: [
    ["Inspect the changes", "Read Before & after, then open Full proposed timetable to see all scheduled activities."],
    ["Adjust the plan", "Use Adjust scheduling preferences to request a different preview. Generate a fresh preview if the event has changed."],
    ["Decide", "Apply schedule saves the checked plan. Discard preview keeps your existing schedule."],
  ],
};

export const resources: Guide = {
  title: "Resources",
  intro: "Check what people, rooms and equipment are available for this event.",
  steps: [
    ["Choose a category", "Switch between Rooms, Staff and Equipment. Search by name, code or capability."],
    ["Check availability", "Open a resource to see its hours, approved outages and assigned activities. View schedule shows its bookings."],
    ["Update the inventory", "Use Add or Edit resource to set capacity, shifts or quantities. Restore availability only when a reported outage has ended early."],
  ],
};

export const history: Guide = {
  title: "History",
  intro: "Trace changes to the event and see who approved them.",
  steps: [
    ["Find a change", "Filter by origin, date or incident. Clear the filters to see all recorded changes."],
    ["Open an entry", "Check the person, time and plan version. Compare the before and after values to see exactly what changed."],
    ["Follow an incident", "If an entry is linked to a report, use View incident to see the original facts and recovery decision."],
  ],
};

export const settings: Guide = {
  title: "Event settings",
  intro: "Update event details and manage the event’s status.",
  steps: [
    ["Edit details", "Choose Save event details to keep your edits. Changing the time zone changes the displayed clock times. Edit the hours to move the event."],
    ["Go live", "Validate the schedule in Schedule. When the event is Ready, return here and select Activate event."],
    ["Finish the event", "Complete a live event when it ends. Completed and archived events are read-only and stay in My Events."],
  ],
};

export const incidents = {
  list: {
    title: "Incidents",
    intro: "Track disruptions and decide which ones need action.",
    steps: [
      ["Report a problem", "Use Report incident for a real delay or outage. Use Simulations to explore a possible problem."],
      ["Find the next action", "Select a status card to filter the queue. Open a report to review facts, supply missing details or compare plans."],
      ["Resolve the incident", "Review the proposed changes before approving a plan. For an ongoing outage, check the resource in Resources."],
    ],
  },
  report: {
    title: "Report incident",
    intro: "Describe what happened, when and who or what was affected.",
    steps: [
      ["Write the report", "Use Hebrew or English. Include the delay or outage window, and say which activities must stay fixed."],
      ["Identify the activity", "Choose Related activity if you know which session is affected. This field is optional."],
      ["Save and review", "Save the report, then choose Analyze report to extract the facts. You will review them before finding plans."],
    ],
    example: "Main Hall is closed from 10:00 to 11:30. Find another room for the keynote and keep the panel at its current time.",
  },
  analyze: {
    title: "Review incident · Analysis",
    intro: "Use Analyze report to turn the saved description into facts you can check.",
    steps: [
      ["Read the original report", "Check that the report describes the disruption and the relevant times."],
      ["Analyze the report", "AI identifies the affected activity or resource. If the analysis failed, Retry analysis uses the same report."],
      ["Review facts", "Answer any follow-up questions. Check the time window, affected items and any fixed placements before confirming."],
    ],
  },
  facts: {
    title: "Review incident · Facts",
    intro: "Compare the extracted facts with the report before confirming.",
    steps: [
      ["Check the disruption", "For a delay, verify the activity and arrival time. For an outage, verify the resource, dates and quantity."],
      ["Clarify or correct", "Answer any questions with Analyze with updated details. Review protected activities and required gaps."],
      ["Confirm facts", "Confirm the details, then choose Find recovery plans. These actions keep the current schedule in place."],
    ],
  },
  confirmed: {
    title: "Review incident · Confirmed facts",
    intro: "The confirmed facts are ready for recovery planning.",
    steps: [
      ["Check the requirements", "Select Review facts again if any details need correcting."],
      ["Find recovery plans", "The system checks possible changes against the confirmed facts and current schedule. If no plan fits, review the reported constraints."],
      ["Compare options", "Open the plans to see the impact of each option. The schedule changes only after approval."],
    ],
  },
  plansReady: {
    title: "Review incident · Plans ready",
    intro: "The facts are confirmed and recovery plans are available.",
    steps: [
      ["Check the facts", "Review the affected activities, resources and any constraints you confirmed."],
      ["View plans", "Compare the proposed changes. Only approving a plan changes the event schedule."],
    ],
  },
  compare: {
    title: "Compare recovery plans",
    intro: "Select an option to compare it with the current schedule.",
    steps: [
      ["Compare the impact", "Check how many activities move, the total delay and the disruption score. A lower score means less disruption."],
      ["Review Before & after", "Check changed rooms, times and assignments. The recommended option has the lowest score among the plans shown."],
      ["Make a decision", "Reject this option discards that choice. Review and approve opens a final check before anything changes."],
    ],
  },
  closed: {
    title: "Incident details",
    intro: "Read the original report and inspect any recorded recovery plan.",
    steps: [
      ["Review the facts", "Check the report, incident status and any confirmed details."],
      ["Trace the outcome", "Open the approved plan if available. History shows changes made to the event."],
    ],
  },
} satisfies Record<string, Guide>;

export const simulations = {
  viewer: {
    title: "Simulations",
    intro: "An event manager can run a simulation to test a possible disruption.",
    steps: [
      ["Check the current plan", "Use Schedule to see confirmed times and rooms, and Resources to check availability."],
      ["Explore a scenario", "Ask the event manager to test a change and share the results. A simulation leaves the current plan intact."],
    ],
  },
  describe: {
    title: "Simulations · Describe",
    intro: "Explore a what-if scenario safely. Your active schedule stays unchanged.",
    steps: [
      ["Describe the change", "Write in Hebrew or English. Name the affected resources or activities and specify a time window."],
      ["Review AI hypothesis", "Check how AI understood the scenario. For a room closure, you can also enter the details manually."],
      ["Check before running", "Review the proposed changes and any activities that should stay fixed."],
    ],
    example: "What if Main Hall is closed from 10:00 to 12:00 and one of our two projectors is unavailable during the same period?",
  },
  review: {
    title: "Simulations · Review hypothesis",
    intro: "Check the proposed changes before running the simulation.",
    steps: [
      ["Check the details", "Confirm the times, resources and quantities. If questions remain, answer them and select Analyze with updated details."],
      ["Adjust the scenario", "Use Add outage or Add activity change to combine changes. Use Keep activities fixed to protect a placement."],
      ["Run simulation", "The system evaluates the changes against the current event. If the version changed, review the description again or start over."],
    ],
  },
  results: {
    title: "Simulations · Results",
    intro: "See which activities are affected and whether a feasible alternative exists.",
    steps: [
      ["Check the impact", "Read the affected activities and violations. Scenario details shows the requested changes and resource availability."],
      ["Compare alternatives", "Expand an option to see its timetable and trade-offs. If no plan fits, read the reason and revise the scenario."],
      ["Try another scenario", "Use Edit scenario to revise these inputs or New scenario to start over. Simulation results never change the event."],
    ],
  },
} satisfies Record<string, Guide>;
