export type CannedResponse = {
  id: string;
  shortcut: string;
  title: string;
  content: string;
  isActive: boolean;
  createdAt: string;
};

export type CannedResponsesPageData = {
  teamId: string;
  teamName: string;
  responses: CannedResponse[];
  canManage: boolean;
};

export type CannedResponsesPageError = {
  message: string;
  denied?: boolean;
};

export type CannedResponseMutationResult = {
  error?: string;
  success?: string;
  response?: CannedResponse;
};

export type CannedResponseInput = {
  shortcut: string;
  title: string;
  content: string;
  isActive?: boolean;
};
