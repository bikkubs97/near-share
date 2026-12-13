#import <Foundation/Foundation.h>
#include <libmtp.h>
#include <libusb.h>
#include <signal.h>
#include <unistd.h>

static FILE *events;
static volatile sig_atomic_t cancelled;
static void cancel(int signalNumber) { cancelled = 1; }
static void emit(NSDictionary *event) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:event options:0 error:nil];
    fwrite(data.bytes,1,data.length,events);
    fputc('\n',events);
    fflush(events);
}
static void fail(NSString *message) {
    emit(@{@"kind":@"error", @"message":message});
}
static NSString *deviceID(LIBMTP_raw_device_t r) {
    return [NSString stringWithFormat:@"%u-%u-%04x-%04x",r.bus_location,r.devnum,r.device_entry.vendor_id,r.device_entry.product_id];
}
static NSString *deviceName(LIBMTP_raw_device_t r) {
    NSString *name = nil;
    libusb_context *ctx = NULL;
    if (libusb_init(&ctx)==0) {
        libusb_device **devices=NULL;
        ssize_t n=libusb_get_device_list(ctx,&devices);
        for (ssize_t i=0;i<n;i++) {
            libusb_device *d=devices[i];
            if (libusb_get_bus_number(d)!=r.bus_location || libusb_get_device_address(d)!=r.devnum) continue;
            struct libusb_device_descriptor desc;
            libusb_device_handle *handle=NULL;
            if (libusb_get_device_descriptor(d,&desc) || !desc.iProduct || libusb_open(d,&handle)) continue;
            unsigned char buf[256]={0};
            if (libusb_get_string_descriptor_ascii(handle,desc.iProduct,buf,255)>0)
                name=[NSString stringWithUTF8String:(char *)buf];
            libusb_close(handle);
        }
        if(devices) libusb_free_device_list(devices,1);
        libusb_exit(ctx);
    }
    if(!name.length && r.device_entry.product) name=[NSString stringWithUTF8String:r.device_entry.product];
    return name.length ? name : @"Android phone";
}

// Only enumerate the destination's direct children. Never build a phone-wide catalog.
static NSDictionary<NSString *,NSNumber *> *children(LIBMTP_mtpdevice_t *dev,uint32_t storage,uint32_t parent) {
    LIBMTP_Clear_Errorstack(dev);
    LIBMTP_file_t *entry=LIBMTP_Get_Files_And_Folders(dev,storage,parent);
    NSMutableDictionary *items=[NSMutableDictionary dictionary];
    BOOL valid=YES;
    while(entry){
        LIBMTP_file_t *next=entry->next;
        NSString *name=entry->filename?[NSString stringWithUTF8String:entry->filename]:nil;
        if(name)items[name.lowercaseString]=@(entry->filetype==LIBMTP_FILETYPE_FOLDER?entry->item_id:0);
        else valid=NO;
        entry->next=NULL;
        LIBMTP_destroy_file_t(entry);
        entry=next;
    }
    if(!valid || LIBMTP_Get_Errorstack(dev))return nil;
    return items;
}
static uint32_t folder(LIBMTP_mtpdevice_t *dev,uint32_t storage,uint32_t parent,NSString *name){
    NSDictionary *entries=children(dev,storage,parent);
    if(!entries || cancelled)return 0;
    NSNumber *existing=entries[name.lowercaseString];
    if(existing)return existing.unsignedIntValue;
    char *value=strdup(name.UTF8String);
    uint32_t created=LIBMTP_Create_Folder(dev,value,parent==LIBMTP_FILES_AND_FOLDERS_ROOT?0:parent,storage);
    free(value);
    return created;
}

typedef struct {
    uint64_t completed, size, total;
    double start, last;
} Meter;
static int progress(uint64_t sent,uint64_t total,const void *data){
    Meter *meter=(Meter *)data;
    if(cancelled)return 1;
    double now=NSProcessInfo.processInfo.systemUptime;
    if(now-meter->last<0.16)return 0;
    meter->last=now;
    @autoreleasepool {
        uint64_t bytes=meter->completed+MIN(meter->size,sent);
        emit(@{@"kind":@"progress",@"bytes":@(bytes),@"total":@(meter->total),@"elapsed":@(now-meter->start)});
    }
    return 0;
}
static NSString *uniqueName(NSString *original, NSMutableSet *used){
    NSCharacterSet *invalid=[NSCharacterSet characterSetWithCharactersInString:@"\\/:*?\"<>|"];
    NSString *name=[[original componentsSeparatedByCharactersInSet:invalid] componentsJoinedByString:@"_"];
    NSString *ext=name.pathExtension, *base=name.stringByDeletingPathExtension;
    for(int i=2;[used containsObject:name.lowercaseString];i++){
        name=[NSString stringWithFormat:@"%@ (%d)",base,i];
        if(ext.length)name=[name stringByAppendingPathExtension:ext];
    }
    [used addObject:name.lowercaseString];
    return name;
}

static void upload(LIBMTP_mtpdevice_t *dev, LIBMTP_devicestorage_t *storage, NSDictionary *request){
    NSArray *paths=request[@"paths"];
    if(![paths isKindOfClass:NSArray.class] || !paths.count){fail(@"Select files first.");return;}
    Meter meter={0};
    NSMutableArray *sizes=[NSMutableArray array];
    for(NSString *path in paths){
        NSDictionary *attr=[NSFileManager.defaultManager attributesOfItemAtPath:path error:nil];
        if(![attr.fileType isEqual:NSFileTypeRegular]){
            fail(@"A selected file is unavailable. Select regular files and retry.");return;
        }
        meter.total+=attr.fileSize;
        [sizes addObject:@(attr.fileSize)];
    }
    if(meter.total>storage->FreeSpaceInBytes){fail(@"Not enough free space on the phone.");return;}
    uint32_t sid=storage->id;
    uint32_t download=folder(dev,sid,LIBMTP_FILES_AND_FOLDERS_ROOT,@"Download");
    uint32_t dest=download?folder(dev,sid,download,@"Near Share"):0;
    NSDictionary *existing=dest?children(dev,sid,dest):nil;
    if(!existing || cancelled){
        fail(cancelled?@"Canceled":@"Cannot access Download/Near Share. Unlock Android and allow file access.");return;
    }
    NSMutableSet *used=[NSMutableSet setWithArray:existing.allKeys];
    NSMutableArray *saved=[NSMutableArray array];
    meter.start=NSProcessInfo.processInfo.systemUptime;
    progress(0,0,&meter);
    for(NSUInteger i=0;i<paths.count;i++)@autoreleasepool {
        if(cancelled){fail(@"Canceled");return;}
        NSString *path=paths[i];
        NSString *name=uniqueName(path.lastPathComponent,used);
        if([name lengthOfBytesUsingEncoding:NSUTF8StringEncoding]>255){fail(@"Shorten the filename and retry.");return;}
        meter.size=[sizes[i] unsignedLongLongValue];
        NSFileHandle *handle=[NSFileHandle fileHandleForReadingAtPath:path];
        if(!handle){fail(@"Cannot read the selected file.");return;}
        LIBMTP_file_t *item=LIBMTP_new_file_t();
        item->storage_id=sid;
        item->parent_id=dest;
        item->filename=strdup(name.UTF8String);
        item->filetype=LIBMTP_FILETYPE_UNKNOWN;
        item->filesize=meter.size;
        int result=LIBMTP_Send_File_From_File_Descriptor(dev,handle.fileDescriptor,item,progress,&meter);
        [handle closeFile];
        uint32_t oid=item->item_id;
        LIBMTP_destroy_file_t(item);
        if(result!=0 || !oid){
            fail(cancelled?@"Canceled":@"USB transfer interrupted. Check the cable, unlock Android and retry.");return;
        }
        LIBMTP_file_t *received=LIBMTP_Get_Filemetadata(dev,oid);
        BOOL matches=received && received->filesize==meter.size && received->parent_id==dest;
        if(received)LIBMTP_destroy_file_t(received);
        if(!matches){fail(@"Could not confirm the saved file. Check Download/Near Share on the phone.");return;}
        meter.completed+=meter.size;
        [saved addObject:name];
        emit(@{@"kind":@"file",@"name":name,@"bytes":@(meter.completed),@"total":@(meter.total),@"elapsed":@(NSProcessInfo.processInfo.systemUptime-meter.start)});
        if([request[@"verify"] boolValue]){
            FILE *scratch=tmpfile();
            BOOL ok=scratch && LIBMTP_Get_File_To_File_Descriptor(dev,oid,fileno(scratch),NULL,NULL)==0;
            if(ok){
                rewind(scratch);
                NSFileHandle *readback=[[NSFileHandle alloc] initWithFileDescriptor:fileno(scratch) closeOnDealloc:NO];
                ok=[[readback readDataToEndOfFile] isEqualToData:[NSData dataWithContentsOfFile:path]];
            }
            if(scratch)fclose(scratch);
            if(!ok){fail(@"Readback failed.");return;}
            emit(@{@"kind":@"verified",@"bytes":@(meter.completed)});
        }
    }
    emit(@{@"kind":@"done",@"files":saved});
}

static void browse(LIBMTP_mtpdevice_t *dev, LIBMTP_devicestorage_t *storage, NSDictionary *request){
    uint32_t parent=[request[@"parent"] unsignedIntValue];
    if(!request[@"parent"])parent=LIBMTP_FILES_AND_FOLDERS_ROOT;
    LIBMTP_file_t *entry=LIBMTP_Get_Files_And_Folders(dev,storage->id,parent);
    NSMutableArray *items=[NSMutableArray array];
    while(entry){
        LIBMTP_file_t *next=entry->next;
        NSString *name=entry->filename?[NSString stringWithUTF8String:entry->filename]:@"";
        [items addObject:@{@"id":@(entry->item_id),@"name":name,@"folder":@(entry->filetype==LIBMTP_FILETYPE_FOLDER),@"size":@(entry->filesize)}];
        entry->next=NULL; LIBMTP_destroy_file_t(entry); entry=next;
    }
    emit(@{@"kind":@"listing",@"parent":@(parent),@"items":items});
}
static void download(LIBMTP_mtpdevice_t *dev, NSDictionary *request){
    NSArray *items=request[@"items"], *paths=request[@"paths"];
    if(items.count!=paths.count || !items.count){fail(@"Select files to copy.");return;}
    Meter meter={0}; NSMutableArray *names=[NSMutableArray array];
    for(NSUInteger i=0;i<items.count;i++){
        LIBMTP_file_t *meta=LIBMTP_Get_Filemetadata(dev,[items[i] unsignedIntValue]);
        if(!meta){fail(@"Could not read file details from the phone.");return;}
        meter.total+=meta->filesize; [names addObject:@(meta->filesize)]; LIBMTP_destroy_file_t(meta);
    }
    meter.start=NSProcessInfo.processInfo.systemUptime; progress(0,0,&meter);
    for(NSUInteger i=0;i<items.count;i++){
        if(cancelled){fail(@"Canceled");return;}
        NSString *path=paths[i]; meter.size=[names[i] unsignedLongLongValue];
        int result=LIBMTP_Get_File_To_File(dev,[items[i] unsignedIntValue],path.fileSystemRepresentation,progress,&meter);
        if(result!=0){fail(@"Copy from phone failed or was interrupted.");return;}
        meter.completed+=meter.size;
        emit(@{@"kind":@"file",@"name":path.lastPathComponent,@"bytes":@(meter.completed),@"total":@(meter.total),@"elapsed":@(NSProcessInfo.processInfo.systemUptime-meter.start)});
    }
    emit(@{@"kind":@"done",@"files":@[]});
}

static void run(NSDictionary *request) {
    LIBMTP_raw_device_t *raw=NULL;
    int count=0;
    LIBMTP_error_number_t status=LIBMTP_Detect_Raw_Devices(&raw,&count);
    if(status!=LIBMTP_ERROR_NONE && status!=LIBMTP_ERROR_NO_DEVICE_ATTACHED){
        fail(@"Cannot scan USB. Check your cable and allow the accessory on your Mac.");
        return;
    }
    if([request[@"cmd"] isEqual:@"scan"]){
        NSMutableArray *list=[NSMutableArray array];
        for(int i=0;i<count;i++) [list addObject:@{@"id":deviceID(raw[i]),@"name":deviceName(raw[i])}];
        emit(@{@"kind":@"devices",@"devices":list});
        free(raw);
        return;
    }
    LIBMTP_mtpdevice_t *device=NULL;
    BOOL found=NO;
    for(int i=0;i<count;i++){
        if(![request[@"id"] isEqual:deviceID(raw[i])])continue;
        found=YES;
        device=LIBMTP_Open_Raw_Device_Uncached(&raw[i]);
        break;
    }
    free(raw);
    if(!device){
        fail(found?@"Unlock your phone and close other USB transfer apps, then retry.":@"USB disconnected. Reconnect and choose File Transfer.");
        return;
    }
    LIBMTP_devicestorage_t *storage=NULL;
    if(LIBMTP_Get_Storage(device,0)==0){
        for(LIBMTP_devicestorage_t *s=device->storage;s;s=s->next){
            if(s->AccessCapability!=0)continue;
            if(!storage || s->StorageType==3) storage=s;
            if(s->StorageType==3)break;
        }
    }
    if(!storage)fail(@"Phone storage unavailable. Unlock Android and allow file access.");
    else if([request[@"cmd"] isEqual:@"probe"])emit(@{@"kind":@"ready",@"writable":@YES});
    else if([request[@"cmd"] isEqual:@"browse"])browse(device,storage,request);
    else if([request[@"cmd"] isEqual:@"download"])download(device,request);
    else if([request[@"cmd"] isEqual:@"send"])upload(device,storage,request);
    LIBMTP_Release_Device(device);
}
int main(void){
    @autoreleasepool {
        events=fdopen(dup(STDOUT_FILENO),"w");
        dup2(STDERR_FILENO,STDOUT_FILENO);
        signal(SIGTERM,cancel);
        NSData *input=[[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
        NSDictionary *request=[NSJSONSerialization JSONObjectWithData:input options:0 error:nil];
        if(![request isKindOfClass:NSDictionary.class])return 1;
        LIBMTP_Init();
        run(request);
    }
    return 0;
}
