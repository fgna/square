import { Module } from '@nestjs/common';
import { CalendarController } from './calendar.controller';
import { CalendarService } from './calendar.service';
import { AllCalendarController } from './all-calendar.controller';
import { AllCalendarService } from './all-calendar.service';

@Module({
  controllers: [CalendarController, AllCalendarController],
  providers: [CalendarService, AllCalendarService],
})
export class CalendarModule {}
