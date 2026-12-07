import type { Request, Response } from 'express';
import { UnauthorizedError } from '../lib/errors.js';
import { campaignService } from '../services/campaign.service.js';

function getAuthContext(req: Request): { userId: string; organizationId: string } {
  if (!req.user) {
    throw new UnauthorizedError('Authentication context missing');
  }
  return { userId: req.user.id, organizationId: req.user.organizationId };
}

export class CampaignController {
  async create(req: Request, res: Response): Promise<void> {
    const { userId, organizationId } = getAuthContext(req);
    const campaign = await campaignService.createCampaign(req.body.name, organizationId, userId);
    res.status(201).json({ data: campaign });
  }

  async list(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const { cursor, limit, search, status } = req.query as {
      cursor?: string;
      limit?: number;
      search?: string;
      status?: never;
    };
    const result = await campaignService.listCampaigns({
      organizationId,
      cursor,
      limit: Number(limit ?? 12),
      search,
      status,
    });
    res.json({ data: result.items, meta: { nextCursor: result.nextCursor } });
  }

  async getById(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const campaign = await campaignService.getCampaign(String(req.params.campaignId), organizationId);
    res.json({ data: campaign });
  }

  async update(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const campaign = await campaignService.updateCampaign(
      String(req.params.campaignId),
      organizationId,
      req.body,
    );
    res.json({ data: campaign });
  }

  async presignUpload(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const result = await campaignService.createPresignedUpload(
      String(req.params.campaignId),
      organizationId,
      req.body,
    );
    res.json({ data: result });
  }

  async startImport(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const campaign = await campaignService.startImport(
      String(req.params.campaignId),
      organizationId,
      req.body.csvFileKey,
      req.body.icpFileKey,
    );
    res.status(202).json({ data: campaign });
  }

  async getProgress(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const progress = await campaignService.getProgress(String(req.params.campaignId), organizationId);
    res.json({ data: progress });
  }

  async savePrompts(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const campaign = await campaignService.savePrompts(
      String(req.params.campaignId),
      organizationId,
      req.body.companyFitPrompt,
      req.body.titleFitPrompt,
    );
    res.json({ data: campaign });
  }

  async start(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const campaign = await campaignService.startQualification(
      String(req.params.campaignId),
      organizationId,
    );
    res.status(202).json({ data: campaign });
  }

  async pause(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const campaign = await campaignService.pauseCampaign(
      String(req.params.campaignId),
      organizationId,
    );
    res.json({ data: campaign });
  }

  async resume(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const campaign = await campaignService.resumeCampaign(
      String(req.params.campaignId),
      organizationId,
    );
    res.status(202).json({ data: campaign });
  }

  async retry(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const campaign = await campaignService.retryCampaign(
      String(req.params.campaignId),
      organizationId,
    );
    res.status(202).json({ data: campaign });
  }

  async cancel(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const campaign = await campaignService.cancelCampaign(
      String(req.params.campaignId),
      organizationId,
    );
    res.json({ data: campaign });
  }

  async delete(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const campaignId = String(req.params.campaignId);
    await campaignService.deleteCampaign(campaignId, organizationId);
    res.json({ data: { id: campaignId, deleted: true } });
  }

  async listLeads(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const { cursor, limit, search, status, sort, includeTotal } = req.query as {
      cursor?: string;
      limit?: number;
      search?: string;
      status?: never;
      sort?: never;
      includeTotal?: boolean;
    };

    const result = await campaignService.listLeads(
      {
        campaignId: String(req.params.campaignId),
        cursor,
        limit: Number(limit ?? 50),
        search,
        status,
        sort,
        includeTotal,
      },
      organizationId,
    );

    res.json({
      data: result.items,
      meta: {
        nextCursor: result.nextCursor,
        totalMatching: result.totalMatching,
      },
    });
  }

  async requestExport(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const { status, search } = (req.body ?? {}) as {
      status?: never;
      search?: string;
    };
    const exportRecord = await campaignService.requestExport(
      String(req.params.campaignId),
      organizationId,
      { status, search },
    );
    res.status(202).json({ data: exportRecord });
  }

  async listExports(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const exportsList = await campaignService.listExports(
      String(req.params.campaignId),
      organizationId,
    );
    res.json({ data: exportsList });
  }

  async getSummary(req: Request, res: Response): Promise<void> {
    const { organizationId } = getAuthContext(req);
    const summary = await campaignService.getSummary(
      String(req.params.campaignId),
      organizationId,
    );
    res.json({ data: summary });
  }
}

export const campaignController = new CampaignController();
