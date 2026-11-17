import { Test } from '@nestjs/testing';
import { TermType } from '@prisma/client';
import type { Response } from 'express';
import { ReportsController } from './reports.controller';
import { ReportsService, type Sf9Report } from './reports.service';
import { tenantStorage } from '../../common/tenant-context';

/**
 * The report-form routes: JSON passthrough plus the `.csv` siblings, which must
 * set the DepEd Content-Disposition names (SF9_<learner>_<term>.csv …) the same
 * way the finance aging / SF1 exports do.
 */

const sf9Fixture: Sf9Report = {
  school: { name: 'HR Main Campus', code: 'hr-main' },
  learner: {
    studentId: 'stu-maria',
    lrn: '136501234567',
    name: 'Santos, Maria',
    firstName: 'Maria',
    lastName: 'Santos',
    middleName: null,
    sex: 'F',
    birthDate: '2013-03-14',
  },
  section: { id: 'sec-amethyst', name: 'Amethyst', gradeLevel: 'G7', levelType: 'JHS', program: null },
  academicYear: { id: 'ay-2026-2027', code: '2026-2027' },
  term: {
    id: 'term-q1',
    code: 'Q1',
    type: TermType.QUARTER,
    startsAt: new Date('2026-06-01T00:00:00.000Z'),
    endsAt: new Date('2026-08-14T00:00:00.000Z'),
  },
  adviser: 'Liwayway Cruz',
  subjects: [
    {
      subjectId: 'sub-mat',
      code: 'MAT-G7',
      name: 'Mathematics 7',
      units: null,
      quarterly: 92,
      remarks: 'Passed',
      source: 'FINAL',
    },
    {
      subjectId: 'sub-sci',
      code: 'SCI-G7',
      name: 'Science 7',
      units: null,
      quarterly: 95,
      remarks: 'Passed',
      source: 'FINAL',
    },
  ],
  gwa: 93.5,
  attendance: { present: 2, late: 1, absent: 1, excused: 1, marked: 5 },
};

function resMock() {
  return { set: jest.fn() } as unknown as Response;
}

/** Controller handlers resolve the tenant out of AsyncLocalStorage — run inside it. */
function inTenant<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    tenantStorage.run({ campusId: 'campus-hr-main' }, () => {
      fn().then(resolve, reject);
    });
  });
}

describe('ReportsController — DepEd report forms', () => {
  let controller: ReportsController;
  const sf9 = jest.fn();
  const sf5 = jest.fn();
  const sf6 = jest.fn();

  beforeEach(async () => {
    sf9.mockReset().mockResolvedValue(sf9Fixture);
    sf5.mockReset();
    sf6.mockReset();
    const moduleRef = await Test.createTestingModule({
      controllers: [ReportsController],
    })
      .useMocker((token) => {
        if (token === ReportsService) return { sf9, sf5, sf6 };
        return jest.fn();
      })
      .compile();
    controller = moduleRef.get(ReportsController);
  });

  it('serves the SF9 JSON payload from the service', async () => {
    const result = await inTenant(() => controller.sf9('enr-maria', { termId: 'term-q1' }));
    expect(result.gwa).toBe(93.5);
    expect(sf9).toHaveBeenCalledWith('campus-hr-main', 'enr-maria', 'term-q1');
  });

  it('renders the SF9 CSV with the DepEd filename and learner columns', async () => {
    const res = resMock();
    const body = await inTenant(() =>
      controller.sf9Csv({ enrollmentId: 'enr-maria', termId: 'term-q1' }, res),
    );

    expect(sf9).toHaveBeenCalledWith('campus-hr-main', 'enr-maria', 'term-q1');
    expect(res.set).toHaveBeenCalledWith({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="SF9_Santos-Maria_Q1.csv"',
    });
    const text = body as string;
    expect(text).toContain('Report card (SF9) - HR Main Campus (hr-main)');
    expect(text).toContain('Learner,"Santos, Maria"');
    expect(text).toContain('Mathematics 7,MAT-G7,92,Passed');
    expect(text).toContain('General weighted average (GWA),93.5');
    expect(text).toContain('Attendance,Present 2,Late 1,Absent 1,Excused 1');
  });

  it('renders the SF5 CSV with one column per learning area and a summary line', async () => {
    sf5.mockResolvedValue({
      school: { name: 'HR Main Campus', code: 'hr-main' },
      section: {
        id: 'sec-amethyst',
        name: 'Amethyst',
        gradeLevel: 'G7',
        levelType: 'JHS',
        program: null,
        adviserName: 'Liwayway Cruz',
      },
      academicYear: { id: 'ay', code: '2026-2027' },
      term: { id: 'term-q1', code: 'Q1', type: TermType.QUARTER },
      subjects: [{ subjectId: 'sub-mat', code: 'MAT-G7', name: 'Mathematics 7' }],
      rows: [
        {
          no: 1,
          enrollmentId: 'enr-maria',
          studentId: 'stu-maria',
          lrn: '136501234567',
          name: 'Santos, Maria',
          sex: 'F',
          grades: [{ subjectId: 'sub-mat', quarterly: 92, remarks: 'Passed' }],
          gwa: 92,
          failedCount: 0,
          decision: 'Promoted',
        },
      ],
      summary: { enrolled: 1, promoted: 1, retained: 0, incomplete: 0 },
    });
    const res = resMock();
    const body = await inTenant(() =>
      controller.sf5Csv({ sectionId: 'sec-amethyst', termId: 'term-q1' }, res),
    );

    expect(res.set).toHaveBeenCalledWith(
      expect.objectContaining({
        'Content-Disposition': 'attachment; filename="SF5_Amethyst_Q1.csv"',
      }),
    );
    const text = body as string;
    expect(text).toContain('No,LRN,Learner,Mathematics 7 (MAT-G7),GWA,Remarks');
    expect(text).toContain('1,136501234567,"Santos, Maria",92,92,Promoted');
    expect(text).toContain('Summary: 1 enrolled, 1 promoted, 0 retained, 0 incomplete');
  });

  it('renders the SF6 CSV per section with repetition rates and totals', async () => {
    sf6.mockResolvedValue({
      school: { name: 'HR Main Campus', code: 'hr-main' },
      academicYear: { id: 'ay', code: '2026-2027' },
      term: { id: 'term-q1', code: 'Q1', type: TermType.QUARTER },
      gradeLevel: 'G7',
      sections: [
        {
          sectionId: 'sec-amethyst',
          name: 'Amethyst',
          levelType: 'JHS',
          program: null,
          adviserName: null,
          enrolled: 2,
          promoted: 1,
          retained: 0,
          incomplete: 1,
          repetitionRate: 0,
        },
      ],
      totals: {
        enrolled: 2,
        promoted: 1,
        retained: 0,
        incomplete: 1,
        repetitionRate: 0,
      },
    });
    const res = resMock();
    const body = await inTenant(() =>
      controller.sf6Csv({ gradeLevel: 'G7', termId: 'term-q1' }, res),
    );

    expect(res.set).toHaveBeenCalledWith(
      expect.objectContaining({
        'Content-Disposition': 'attachment; filename="SF6_G7_Q1.csv"',
      }),
    );
    const text = body as string;
    expect(text).toContain('Section,Level,Program,Adviser,Enrolled,Promoted,Retained,Incomplete,Repetition rate %');
    expect(text).toContain('Amethyst,JHS,,,2,1,0,1,0');
    expect(text).toContain('Totals,,,,2,1,0,1,0');
  });

  it('delegates SF5/SF6 JSON reads to the service', async () => {
    sf5.mockResolvedValue({});
    sf6.mockResolvedValue({});
    await inTenant(() =>
      controller.sf5({ sectionId: 'sec-amethyst', termId: 'term-q1' }),
    );
    await inTenant(() => controller.sf6({ gradeLevel: 'G7', termId: 'term-q1' }));
    expect(sf5).toHaveBeenCalledWith('campus-hr-main', 'sec-amethyst', 'term-q1');
    expect(sf6).toHaveBeenCalledWith('campus-hr-main', 'G7', 'term-q1', undefined);
  });
});
