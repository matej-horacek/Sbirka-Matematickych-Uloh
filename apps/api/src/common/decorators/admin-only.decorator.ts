import { SetMetadata } from '@nestjs/common';

export const IS_ADMIN_ONLY = 'isAdminOnly';
/** Only ADMIN and SUPERADMIN; everyone else gets 403. Put it on the whole controller. */
export const AdminOnly = () => SetMetadata(IS_ADMIN_ONLY, true);
