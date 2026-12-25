import { deepStrictEqual as assertEquals } from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { FileContent, type WorkflowRun } from "../src/github/github.ts";
import {
  buildHtmlReportData,
  computeScaleSec,
  createHtmlReport,
} from "../src/output/html/report.ts";
import type { TimelineJobs } from "../src/models/types.ts";
import { WorkflowModel } from "../src/models/workflow_file.ts";

const makeWorkflowModel = (yamlContent: string): WorkflowModel =>
  new WorkflowModel(
    new FileContent({
      type: "file",
      size: yamlContent.length,
      name: "ci.yml",
      path: ".github/workflows/ci.yml",
      content: Buffer.from(yamlContent, "utf8").toString("base64"),
      sha: "abc123",
      url: "https://api.github.com/repos/owner/repo/contents/.github/workflows/ci.yml",
      git_url: null,
      html_url: null,
      download_url: null,
    }),
  );

// changes -> ci -> actions-timeline, captured while actions-timeline is still
// running its post step. `changes` is skipped on push events.
const serialJobs: TimelineJobs = [
  {
    id: 1,
    name: "changes",
    status: "completed",
    conclusion: "skipped",
    created_at: "2026-01-01T00:00:00Z",
    started_at: "2026-01-01T00:00:00Z",
    completed_at: "2026-01-01T00:00:00Z",
    steps: [],
  },
  {
    id: 2,
    name: "ci",
    status: "completed",
    conclusion: "success",
    created_at: "2026-01-01T00:00:00Z",
    started_at: "2026-01-01T00:00:02Z",
    completed_at: "2026-01-01T00:02:22Z",
    steps: [],
  },
  {
    id: 3,
    name: "actions-timeline",
    status: "in_progress",
    conclusion: null,
    created_at: "2026-01-01T00:02:23Z",
    started_at: "2026-01-01T00:02:26Z",
    completed_at: null,
    steps: [
      {
        name: "Set up job",
        number: 1,
        status: "completed",
        conclusion: "success",
        started_at: "2026-01-01T00:02:26Z",
        completed_at: "2026-01-01T00:02:28Z",
      },
    ],
  },
];

const serialWorkflowYaml = `
name: CI
jobs:
  changes:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
  ci:
    needs: changes
    if: \${{ !failure() && !cancelled() }}
    runs-on: ubuntu-latest
  actions-timeline:
    needs: ci
    runs-on: ubuntu-latest
`;

const baseRun: WorkflowRun = {
  id: 1001,
  run_number: 42,
  name: "CI",
  event: "push",
  head_sha: "abcdef1234567890",
  head_branch: "main",
  conclusion: "success",
  html_url: "https://github.com/owner/repo/actions/runs/1001",
  path: ".github/workflows/ci.yml",
  run_attempt: 1,
  run_started_at: "2026-01-01T00:00:00Z",
  repository: {
    name: "repo",
    owner: { login: "owner" },
  },
};

test(computeScaleSec.name, () => {
  assertEquals(computeScaleSec(55), 60);
  assertEquals(computeScaleSec(865), 900);
  assertEquals(computeScaleSec(732), 900);
  assertEquals(computeScaleSec(0), 6);
});

test(buildHtmlReportData.name, async (t) => {
  await t.test(
    "groups composite and parallel steps, strips prefixes, and marks CP children",
    () => {
      const jobs: TimelineJobs = [
        {
          id: 10,
          name: "test",
          html_url: "https://github.com/owner/repo/actions/runs/1001/job/10",
          status: "completed",
          conclusion: "success",
          created_at: "2026-01-01T00:00:00Z",
          started_at: "2026-01-01T00:00:05Z",
          completed_at: "2026-01-01T00:01:30Z",
          steps: [
            {
              name: "Prepare",
              number: 1,
              status: "completed",
              conclusion: "success",
              started_at: "2026-01-01T00:00:05Z",
              completed_at: "2026-01-01T00:00:35Z",
            },
            {
              name: "(sub) Install deps",
              number: 1,
              status: "completed",
              conclusion: "success",
              started_at: "2026-01-01T00:00:05.500Z",
              completed_at: "2026-01-01T00:00:20.000Z",
              timelineRowKind: "composite-child",
            },
            {
              name: "(sub) Build",
              number: 1,
              status: "completed",
              conclusion: "success",
              started_at: "2026-01-01T00:00:20.000Z",
              completed_at: "2026-01-01T00:00:35.000Z",
              timelineRowKind: "composite-child",
            },
            {
              name: "Parallel group",
              number: 2,
              status: "completed",
              conclusion: "success",
              started_at: "2026-01-01T00:00:35Z",
              completed_at: "2026-01-01T00:01:30Z",
              timelineRowKind: "parallel-parent",
            },
            {
              name: "(bg) Fast task",
              timelineOriginalName: "Fast task",
              number: 2,
              status: "completed",
              conclusion: "success",
              started_at: "2026-01-01T00:00:35Z",
              completed_at: "2026-01-01T00:00:55Z",
              timelineRowKind: "parallel-child",
            },
            {
              name: "(bg) Slow task",
              timelineOriginalName: "Slow task",
              number: 3,
              status: "completed",
              conclusion: "success",
              started_at: "2026-01-01T00:00:35Z",
              completed_at: "2026-01-01T00:01:30Z",
              timelineRowKind: "parallel-child",
            },
          ],
        },
        {
          id: 20,
          name: "deploy",
          html_url: "https://github.com/owner/repo/actions/runs/1001/job/20",
          status: "completed",
          conclusion: "skipped",
          started_at: null,
          completed_at: null,
          steps: [],
        },
      ];

      const data = buildHtmlReportData(baseRun, jobs, {
        workflowModel: makeWorkflowModel(`
name: CI
jobs:
  test:
    runs-on: ubuntu-latest
  deploy:
    needs: test
    runs-on: ubuntu-latest
`),
      });

      assertEquals(data.wallSec, 90);
      assertEquals(data.scaleSec, 90);
      assertEquals(data.jobs.length, 2);
      assertEquals(data.jobs[0].isCp, true);
      assertEquals(data.jobs[0].waitDur, 5);
      assertEquals(data.jobs[0].execDur, 85);
      assertEquals(data.jobs[0].rawStepCount, 3);
      assertEquals(data.jobs[0].items, [
        {
          kind: "composite",
          name: "Prepare",
          number: 1,
          conclusion: "success",
          start: 5,
          end: 35,
          dur: 30,
          isCp: true,
          children: [
            {
              name: "Install deps",
              number: 1,
              conclusion: "success",
              start: 5.5,
              end: 20,
              dur: 14.5,
              isCp: true,
            },
            {
              name: "Build",
              number: 1,
              conclusion: "success",
              start: 20,
              end: 35,
              dur: 15,
              isCp: true,
            },
          ],
        },
        {
          kind: "parallel",
          name: "Parallel group",
          number: 2,
          conclusion: "success",
          start: 35,
          end: 90,
          dur: 55,
          isCp: true,
          children: [
            {
              name: "Fast task",
              number: 2,
              conclusion: "success",
              start: 35,
              end: 55,
              dur: 20,
              isCp: false,
            },
            {
              name: "Slow task",
              number: 3,
              conclusion: "success",
              start: 35,
              end: 90,
              dur: 55,
              isCp: true,
            },
          ],
        },
      ]);
      assertEquals(data.jobs[1].conclusion, "skipped");
      assertEquals(data.jobs[1].isCp, false);
    },
  );

  await t.test(
    "groups parallel children with nested composite rows and counts actual steps",
    () => {
      const jobs: TimelineJobs = [
        {
          id: 20,
          name: "build",
          status: "completed",
          conclusion: "success",
          created_at: "2026-01-01T00:00:00Z",
          started_at: "2026-01-01T00:00:00Z",
          completed_at: "2026-01-01T00:00:50Z",
          html_url: "https://github.com/owner/repo/actions/runs/42/job/20",
          steps: [
            {
              name: "Parallel group",
              number: 4,
              status: "completed",
              conclusion: "success",
              started_at: "2026-01-01T00:00:00Z",
              completed_at: "2026-01-01T00:00:50Z",
              timelineRowKind: "parallel-parent",
            },
            {
              name: "(bg) Setup A",
              timelineOriginalName: "Setup A",
              number: 2,
              status: "completed",
              conclusion: "success",
              started_at: "2026-01-01T00:00:00Z",
              completed_at: "2026-01-01T00:00:20Z",
              timelineRowKind: "parallel-child",
            },
            {
              name: "(sub) A sub 1",
              number: 2,
              status: "completed",
              conclusion: "success",
              started_at: "2026-01-01T00:00:00Z",
              completed_at: "2026-01-01T00:00:10Z",
              timelineRowKind: "composite-child",
            },
            {
              name: "(sub) A sub 2",
              number: 2,
              status: "completed",
              conclusion: "success",
              started_at: "2026-01-01T00:00:10Z",
              completed_at: "2026-01-01T00:00:20Z",
              timelineRowKind: "composite-child",
            },
            {
              name: "(bg) Slow B",
              timelineOriginalName: "Slow B",
              number: 3,
              status: "completed",
              conclusion: "success",
              started_at: "2026-01-01T00:00:00Z",
              completed_at: "2026-01-01T00:00:50Z",
              timelineRowKind: "parallel-child",
            },
            {
              name: "Done",
              number: 5,
              status: "completed",
              conclusion: "success",
              started_at: "2026-01-01T00:00:50Z",
              completed_at: "2026-01-01T00:00:50Z",
            },
          ],
        },
      ];

      const data = buildHtmlReportData(baseRun, jobs, {
        workflowModel: makeWorkflowModel(`
name: CI
jobs:
  build:
    runs-on: ubuntu-latest
`),
      });
      const job = data.jobs[0];

      assertEquals(job.rawStepCount, 3);
      assertEquals(job.items.length, 2);

      const parallel = job.items[0];
      assertEquals(parallel.kind, "parallel");
      assertEquals(parallel.children.length, 2);
      assertEquals(parallel.children[0].name, "Setup A");
      assertEquals(parallel.children[0].isCp, false);
      assertEquals(
        parallel.children[0].children?.map((s) => s.name),
        ["A sub 1", "A sub 2"],
      );
      assertEquals(parallel.children[1].name, "Slow B");
      assertEquals(parallel.children[1].isCp, true);
      assertEquals(job.items[1].name, "Done");
    },
  );

  await t.test("marks every job on the needs chain as CP", () => {
    const data = buildHtmlReportData(baseRun, serialJobs, {
      workflowModel: makeWorkflowModel(serialWorkflowYaml),
    });

    assertEquals(
      {
        criticalPathAvailable: data.criticalPathAvailable,
        isCp: data.jobs.map((job) => [job.name, job.isCp]),
      },
      {
        criticalPathAvailable: true,
        isCp: [
          ["changes", false],
          ["ci", true],
          ["actions-timeline", true],
        ],
      },
    );
  });

  await t.test(
    "does not mark any job as CP when the workflow file is unavailable",
    () => {
      const data = buildHtmlReportData(baseRun, serialJobs);

      assertEquals(
        {
          criticalPathAvailable: data.criticalPathAvailable,
          isCp: data.jobs.map((job) => [job.name, job.isCp]),
        },
        {
          criticalPathAvailable: false,
          isCp: [
            ["changes", false],
            ["ci", false],
            ["actions-timeline", false],
          ],
        },
      );
    },
  );
});

test("HTML report explains why the critical path is missing", async (t) => {
  const cpNotice = "Critical path is not shown because the workflow file";
  const cpControls = [
    'data-expand="cp"',
    'data-filter="cp"',
    'class="sw sw-cp"',
  ];

  await t.test("without the workflow file", () => {
    const html = createHtmlReport(baseRun, serialJobs);

    assertEquals(
      [html.includes(cpNotice), ...cpControls.map((c) => html.includes(c))],
      [true, false, false, false],
    );
  });

  await t.test("with the workflow file", () => {
    const html = createHtmlReport(baseRun, serialJobs, {
      workflowModel: makeWorkflowModel(serialWorkflowYaml),
    });

    assertEquals(
      [html.includes(cpNotice), ...cpControls.map((c) => html.includes(c))],
      [false, true, true, true],
    );
  });
});

test(createHtmlReport.name, () => {
  const jobs: TimelineJobs = [
    {
      id: 1,
      name: "build </script><script>alert(1)</script>",
      status: "completed",
      conclusion: "failure",
      started_at: "2026-01-01T00:00:01Z",
      completed_at: "2026-01-01T00:00:11Z",
      steps: [],
    },
  ];

  const html = createHtmlReport({ ...baseRun, conclusion: "failure" }, jobs, {
    showWaitingRunner: false,
  });

  assertEquals(html.startsWith("<!DOCTYPE html>"), true);
  assertEquals(html.includes("run-card is-failed"), true);
  assertEquals(html.includes("</script><script>alert(1)</script>"), false);
  assertEquals(html.includes("\\u003c/script>"), true);
  assertEquals(html.includes('id="toggleWait" checked'), false);

  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assertEquals(scriptMatch !== null, true);
  new Function(scriptMatch?.[1] ?? "");
});

test("HTML template script renders nested parallel composites without throwing", () => {
  const jobs: TimelineJobs = [
    {
      id: 99,
      name: "build",
      status: "completed",
      conclusion: "success",
      created_at: "2026-01-01T00:00:00Z",
      started_at: "2026-01-01T00:00:05Z",
      completed_at: "2026-01-01T00:00:55Z",
      html_url: "https://github.com/owner/repo/actions/runs/1001/job/99",
      steps: [
        {
          name: "Parallel group",
          number: 4,
          status: "completed",
          conclusion: "success",
          started_at: "2026-01-01T00:00:05Z",
          completed_at: "2026-01-01T00:00:55Z",
          timelineRowKind: "parallel-parent",
        },
        {
          name: "(bg) Setup A",
          timelineOriginalName: "Setup A",
          number: 2,
          status: "completed",
          conclusion: "success",
          started_at: "2026-01-01T00:00:05Z",
          completed_at: "2026-01-01T00:00:25Z",
          timelineRowKind: "parallel-child",
        },
        {
          name: "(sub) Sub 1",
          number: 2,
          status: "completed",
          conclusion: "success",
          started_at: "2026-01-01T00:00:05Z",
          completed_at: "2026-01-01T00:00:15Z",
          timelineRowKind: "composite-child",
        },
        {
          name: "(bg) Slow B",
          timelineOriginalName: "Slow B",
          number: 3,
          status: "completed",
          conclusion: "success",
          started_at: "2026-01-01T00:00:05Z",
          completed_at: "2026-01-01T00:00:55Z",
          timelineRowKind: "parallel-child",
        },
      ],
    },
  ];

  const html = createHtmlReport(baseRun, jobs, {
    workflowModel: makeWorkflowModel(`
name: CI
jobs:
  build:
    runs-on: ubuntu-latest
`),
  });
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assertEquals(scriptMatch !== null, true);

  const elements = new Map<string, Record<string, unknown>>();
  const makeEl = (id: string) => {
    const el: Record<string, unknown> = {
      id,
      innerHTML: "",
      textContent: "",
      style: {},
      checked: true,
      classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
      addEventListener() {},
      querySelectorAll: () => [],
      getAttribute: () => null,
    };
    elements.set(id, el);
    return el;
  };
  for (const id of [
    "rows",
    "axisTicks",
    "axisScale",
    "toggleWait",
    "tooltip",
    "ttName",
    "ttDur",
    "cursor",
    "cursorLabel",
    "zoomSel",
    "zoomBadge",
    "zoomRange",
    "zoomReset",
    "gridWrap",
  ]) {
    makeEl(id);
  }

  const sandbox = {
    document: {
      activeElement: null,
      getElementById: (id: string) => elements.get(id) ?? makeEl(id),
      querySelectorAll: () => [],
    },
    window: { addEventListener() {} },
    Array,
    Number,
    String,
    Math,
    Set,
    Object,
    JSON,
  };
  vm.runInNewContext(scriptMatch?.[1] ?? "", sandbox);
  const rowsHtml = String(elements.get("rowsRoot")?.innerHTML ?? "");
  assertEquals(rowsHtml.includes("Setup A"), true);
  assertEquals(rowsHtml.includes('data-comp-key="99:p:4:2"'), true);
  assertEquals(rowsHtml.includes('aria-expanded="false"'), true);
});
