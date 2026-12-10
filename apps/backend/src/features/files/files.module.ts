import { Module } from '@nestjs/common';
import { RoomsModule } from '../rooms/rooms.module';
import { OrphanFilesService } from './orphan-files.service';

@Module({
  imports: [RoomsModule],
  providers: [OrphanFilesService],
})
export class FilesModule {}
