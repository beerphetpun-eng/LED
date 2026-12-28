export type UserNotes = {
  bookmarked: boolean;
  hidden: boolean;
  stars: number;
  comment: string;
  auctionStatus: string;
  protected: boolean;
};
export type PropertyTag = { id: string; name: string };
export type Tag = PropertyTag & { count: number };
export type DetailAction = "photos" | "deeds";
export type Parcel = {
  deed: string;
  latitude: number | null;
  longitude: number | null;
  status: string;
  evidenceUrl?: string;
  mapEvidenceUrl?: string;
  backgroundReady?: boolean;
  note?: string;
  lookupWarning?: string;
};
export type CaseBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};
export type FacebookResult = {
  checkedAt?: string;
  dateGroups?: { date: string; stages: FacebookPropertyStage[] }[];
  caseFilter?: {
    status:
      | "scanning"
      | "matched"
      | "no_match"
      | "incomplete"
      | "unreadable"
      | "no_case";
    checked: number;
    total: number;
    matched: number;
    unreadable: number;
    uncertainRows?: number;
    verified?: number;
    corroborated?: number;
    incomplete: number;
  };
  posts: {
    url: string;
    text: string;
    publishedOn: string;
    publishedAt?: string;
    match: { date: string; auction: string; kind: "result" | "announcement" };
    images: {
      url: string;
      sourceUrl: string;
      photoId: string;
      caseBoxes?: CaseBox[];
      matchProof?: {
        method: string;
        observedCaseNumber: string;
        sequence: string;
        plaintiff: string;
        reason: string;
      };
    }[];
    expectedPhotos?: number | null;
    photoCountVerified?: boolean;
    downloadedPhotos?: number;
  }[];
};
export type FacebookKind = "announcement" | "result";
export type FacebookCoverage = {
  kind: FacebookKind;
  required: boolean;
  state: "complete" | "partial" | "missing" | "not_due";
  photoComplete: boolean;
  downloadedPhotos: number;
  expectedPhotos: number | null;
  eligibleAlbums: number;
  completedAlbums: number;
};
export type FacebookPropertyStage = FacebookCoverage & {
  posts: FacebookResult["posts"];
  caseFilter?: FacebookResult["caseFilter"];
};
export type FacebookMapping = {
  total: number;
  matched: number;
  unmatched: number;
  complete: boolean;
  pendingPhotos: number;
  checkedAt: string | null;
  unmatchedProperties: {
    id: string;
    caseNumber: string;
    assetSequence: string;
  }[];
};
export type FacebookLibraryPost = Omit<
  FacebookResult["posts"][number],
  "match"
> & {
  albumKey: string;
  kind: FacebookKind | null;
  eligible: boolean;
  complete: boolean;
};
export type FacebookLibraryStage = FacebookCoverage & {
  posts: FacebookLibraryPost[];
  mapping: FacebookMapping;
  checkedAt: string | null;
  review?: {
    status:
      | "not_due"
      | "complete"
      | "incomplete_album"
      | "other_office"
      | "awaiting_announcement"
      | "not_observed"
      | "not_checked";
    message: string;
  };
};
export type FacebookLibraryStatus = {
  running: boolean;
  checkedAt?: string;
  total: number;
  complete: number;
  partial: number;
  photos: number;
  warnings: string[];
  progress?: {
    message: string;
    targetDate: string | null;
    targetKind?: FacebookKind | null;
  } | null;
  activePhase?: string | null;
  activeDate?: string | null;
  activeKind?: FacebookKind | null;
  targetDates?: string[];
  lastDailyAt?: string | null;
  nextDailyAt?: string | null;
  lastError?: string | null;
};
export type AuctionReport = {
  attempts?: number;
  date: string;
  status: "matched" | "conflict" | "not_observed";
  sourceUrl: string;
  checkedAt: string;
  lastCheckedAt?: string;
  latestStatus?: "not_observed";
  propertyId?: string;
  identity: {
    caseNumber: string;
    court: string;
    deed: string;
    plaintiff: string;
  };
  records: {
    date: string;
    outcome: string;
    reportedAppraisal: number | null;
    reportedSalePrice: number | null;
    screenshotUrl: string;
    sha256: string;
  }[];
};
export type FacebookLibraryData = FacebookLibraryStatus & {
  groups: {
    date: string | null;
    properties: number;
    available: boolean;
    awaitingAnnouncement: boolean;
    checkedAt: string | null;
    photoComplete: boolean;
    bothPhotoComplete?: boolean;
    officialReports?: AuctionReport[];
    stages?: FacebookLibraryStage[];
    sourceContext?: {
      offices: string[];
      otherOfficeProperties: number;
      total: number;
      scope: "other_office" | "mixed" | "local_or_unknown";
      message: string;
    };
    downloadedPhotos: number;
    expectedPhotos: number | null;
    eligibleAlbums: number;
    completedAlbums: number;
    mapping: FacebookMapping;
    posts: FacebookLibraryPost[];
  }[];
};
export type Property = {
  tag?: PropertyTag | null;
  id: string;
  componentKey?: string;
  address?: string;
  assetComponents?: Property[];
  propertyType: string;
  province: string;
  district: string;
  subdistrict: string;
  deed: string;
  assetSequence: string;
  caseNumber: string;
  plaintiff: string;
  saleLot: string;
  landDocument?: string;
  price: number | null;
  pricing: {
    appraisal: number | null;
    carriesMortgage: boolean;
    mortgageDebt: number | null;
    total: number | null;
    options: {
      discount: number;
      appraisal: number | null;
      total: number | null;
    }[];
    warning: string | null;
    mortgageClause: string | null;
  };
  areaSqWa: number | null;
  areaUnit?: "sqm" | "sqwa";
  areaText: string;
  auctionDates: string[];
  screenshotUrl: string;
  evidenceReady?: boolean;
  evidenceImages?: {
    total: number;
    loaded: number;
    checkedAt: string;
    photos?: { total: number; loaded: number };
    previousCaptureKept?: boolean;
    photoChecks?: {
      attempts: number;
      checkedAt?: string;
      recovered: string[];
      failures: {
        url: string;
        kind: string;
        status?: number;
        contentType?: string;
      }[];
    };
  };
  parcels: Parcel[];
  status: string;
  error?: string;
  user: UserNotes;
  firstSeen: string;
  lastSeen: string;
  syncCount: number;
  facebook?: FacebookResult;
  auctionReports?: AuctionReport[];
};
export type Province = {
  code: string;
  name: string;
  districts: { code: string; name: string }[];
};
export type Settings = {
  enabled: boolean;
  intervalHours: number;
  scopes: { provinceCode: string; districtCodes: string[] }[];
  retention: string;
  duplicatePolicy?: "skip_unchanged" | "refresh_all";
};
export type Runtime = {
  running: boolean;
  status: string;
  message: string;
  pages?: number;
  seen?: number;
  skippedRed?: number;
  skippedExisting?: number;
  nextRunAt?: string;
  geoRetryAt?: string | null;
  nextGeoRunAt?: string;
  quotaMessage?: string;
  scopeIndex?: number;
  scopeCount?: number;
  geoDone?: number;
  geoTotal?: number;
};
export type SyncResponse = {
  officialReports?: OfficialReportScheduleStatus | null;
  hosting?: {
    publicUrl: string | null;
    tunnelUrl?: string | null;
    entry?: {
      entryUrl: string | null;
      publishedAt: string | null;
      lastError: string | null;
      running: boolean;
      attempts: number;
    } | null;
    updatedAt: string | null;
    temporary: boolean;
  } | null;
  settings: Settings;
  runtime: Runtime;
  alerts: SyncAlert[];
  facebookLibrary: FacebookLibraryStatus;
  lastCleanup?: { at: string; deleted: number };
};
export type OfficialReportScheduleStatus = {
  enabled: boolean;
  running: boolean;
  checking: boolean;
  lastBatchAt: string | null;
  lastCompletedDay: string | null;
  lastError: string | null;
  retryAt: string | null;
  nextCheckAt: string | null;
  nextDailyAt: string;
  pendingProperties: number;
  pendingDates: number;
  dueProperties: number;
  unverifiableProperties: number;
  failedProperties: number;
  checkedProperties: number;
  confirmedDates: number;
  progress: {
    startedAt: string;
    done: number;
    total: number;
    caseNumber: string | null;
  } | null;
  waitingForSources: boolean;
};
export type SyncAlert = {
  id: string;
  message: string;
  createdAt: string;
  retryable: boolean;
  retryCount: number | null;
  checkedAt: string | null;
  recoveredAt: string | null;
};
export type Filters = Record<string, string>;
export type Library = {
  items: Property[];
  total: number;
  facets: {
    provinces: string[];
    districts: string[];
    types: string[];
    maxPrice: number;
    maxRai: number;
  };
};
