CREATE TABLE "data_sources" (
	"user_id" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"via" text,
	"kind" text NOT NULL,
	"platform" text,
	"manufacturer" text,
	"model" text,
	"package_name" text,
	"metrics" jsonb NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_data_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "data_sources_user_id_key_pk" PRIMARY KEY("user_id","key")
);
--> statement-breakpoint
ALTER TABLE "data_sources" ADD CONSTRAINT "data_sources_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;