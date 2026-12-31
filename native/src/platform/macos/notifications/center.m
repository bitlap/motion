// 系统通知中心由应用统一接管。模块只能替换自己的待发通知，不能清空其他来源。
#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

typedef void (*Completion)(void *, int);
typedef void (*OpenNotification)(const char *, const char *);

API_AVAILABLE(macos(10.14))
@interface MotionNotificationDelegate : NSObject <UNUserNotificationCenterDelegate>
@property(nonatomic) OpenNotification open;
@end
@implementation MotionNotificationDelegate
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))done {
    if (@available(macOS 11, *)) {
        done(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList | UNNotificationPresentationOptionSound);
    } else {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        done(UNNotificationPresentationOptionAlert | UNNotificationPresentationOptionSound);
#pragma clang diagnostic pop
    }
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
 didReceiveNotificationResponse:(UNNotificationResponse *)response
          withCompletionHandler:(void (^)(void))done {
    NSDictionary *info = response.notification.request.content.userInfo;
    if ([response.actionIdentifier isEqualToString:UNNotificationDefaultActionIdentifier]
        && [info[@"source"] isKindOfClass:NSString.class] && [info[@"target"] isKindOfClass:NSString.class]) {
        self.open([info[@"source"] UTF8String], [info[@"target"] UTF8String]);
    }
    done();
}
@end

// 命令行开发进程没有可注册的应用包，直接创建通知中心会触发系统异常。
static MotionNotificationDelegate *delegate API_AVAILABLE(macos(10.14));
void motion_install_notifications(OpenNotification open) {
    if (![NSBundle.mainBundle.bundleURL.pathExtension isEqualToString:@"app"] || !NSBundle.mainBundle.bundleIdentifier) return;
    if (@available(macOS 10.14, *)) {
        delegate = [MotionNotificationDelegate new];
        delegate.open = open;
        UNUserNotificationCenter.currentNotificationCenter.delegate = delegate;
    }
}

static void replaceRequests(UNUserNotificationCenter *center, NSString *source, NSArray *items, void *context, Completion done) API_AVAILABLE(macos(10.14)) {
    NSString *prefix = [NSString stringWithFormat:@"motion.%@.", source];
    [center getPendingNotificationRequestsWithCompletionHandler:^(NSArray<UNNotificationRequest *> *pending) {
        NSMutableSet *obsolete = [NSMutableSet set];
        for (UNNotificationRequest *request in pending) {
            if ([request.identifier hasPrefix:prefix]) [obsolete addObject:request.identifier];
        }
        dispatch_group_t batch = dispatch_group_create();
        __block BOOL failed = NO;
        for (NSDictionary *item in items) {
            NSString *identifier = [prefix stringByAppendingString:item[@"id"]];
            [obsolete removeObject:identifier];
            UNMutableNotificationContent *content = [UNMutableNotificationContent new];
            content.title = item[@"title"];
            content.body = item[@"body"];
            content.userInfo = @{@"source":source, @"target":item[@"target"]};
            if ([item[@"sound"] boolValue]) content.sound = UNNotificationSound.defaultSound;
            NSDateComponents *parts = [NSDateComponents new];
            parts.year = [item[@"year"] integerValue];
            parts.month = [item[@"month"] integerValue];
            parts.day = [item[@"day"] integerValue];
            parts.hour = [item[@"hour"] integerValue];
            parts.minute = [item[@"minute"] integerValue];
            parts.second = 0;
            parts.calendar = [[NSCalendar alloc] initWithCalendarIdentifier:NSCalendarIdentifierGregorian];
            UNNotificationTrigger *trigger = [item[@"test"] boolValue]
                ? (UNNotificationTrigger *)[UNTimeIntervalNotificationTrigger triggerWithTimeInterval:1 repeats:NO]
                : [UNCalendarNotificationTrigger triggerWithDateMatchingComponents:parts repeats:NO];
            UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:identifier content:content trigger:trigger];
            dispatch_group_enter(batch);
            [center addNotificationRequest:request withCompletionHandler:^(NSError *error) {
                if (error) @synchronized (obsolete) { failed = YES; }
                dispatch_group_leave(batch);
            }];
        }
        if (obsolete.count) [center removePendingNotificationRequestsWithIdentifiers:obsolete.allObjects];
        dispatch_group_notify(batch, dispatch_get_main_queue(), ^{ done(context, failed ? 2 : 0); });
    }];
}

void motion_schedule_notifications(const char *json, void *context, Completion done) {
    @autoreleasepool {
        NSDictionary *payload = [NSJSONSerialization JSONObjectWithData:[[NSString stringWithUTF8String:json] dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
        NSString *source = payload[@"source"];
        NSArray *items = payload[@"items"];
        BOOL request = [payload[@"request"] boolValue];
        if (@available(macOS 10.14, *)) {
            if (!delegate) { done(context, (request || items.count) ? 3 : 0); return; }
            UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
            if (request) {
                [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound
                                     completionHandler:^(BOOL granted, NSError *error) {
                    done(context, error ? 2 : (granted ? 0 : 1));
                }];
            } else if (items.count == 0) {
                replaceRequests(center, source, items, context, done);
            } else {
                [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
                    if (settings.authorizationStatus != UNAuthorizationStatusAuthorized && settings.authorizationStatus != UNAuthorizationStatusProvisional) {
                        done(context, 1);
                        return;
                    }
                    replaceRequests(center, source, items, context, done);
                }];
            }
        } else {
            done(context, (request || items.count) ? 2 : 0);
        }
    }
}
