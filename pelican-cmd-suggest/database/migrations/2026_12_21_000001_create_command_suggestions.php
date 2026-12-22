<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('pelican_cmd_suggest', function (Blueprint $table) {
            $table->unsignedInteger('server_id')->primary();
            $table->foreign('server_id')->references('id')->on('servers')->cascadeOnDelete();
            $table->boolean('enabled');
            $table->boolean('ready')->default(false);
            $table->string('jar')->nullable();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('pelican_cmd_suggest');
    }
};
